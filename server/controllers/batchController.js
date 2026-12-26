// F11 — batch report analysis.
// POST /api/batches          multipart: images (2–10 files), reports (JSON array of
//                            report texts, same order), name?, teamId?
// GET  /api/batches          the user's batches with progress
// GET  /api/batches/:id      one batch, its analyses ranked by reliability score

const mongoose = require('mongoose');
const Analysis = require('../models/Analysis');
const Batch = require('../models/Batch');
const User = require('../models/User');
const { uploadImage } = require('../services/cloudinaryService');
const { runBatch } = require('../services/batchService');
const { reserveAnalyses, releaseAnalyses, teamStorageProblem } = require('../services/quotaService');
const { getRetentionForUser } = require('../services/analysisCleanupService');
const { imageFieldsFromUpload } = require('../utils/imageAccess');
const { encrypt } = require('../utils/encryption');
const { expiryDate } = require('../utils/retention');
const { logAction } = require('../utils/auditLogger');
const { isTeamMember, warnIfQuotaCrossed } = require('./analysisController');

const BYTES_PER_MB = 1024 * 1024;
const MIN_ITEMS = 2;
const maxItems = () => {
  const value = Number(process.env.BATCH_MAX_ITEMS);
  return Number.isInteger(value) && value >= MIN_ITEMS ? value : 10;
};
const MAX_REPORT_LENGTH = 20000;

const parseReports = (raw) => {
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

// Progress numbers for a list of analyses
const summarize = (analyses) => {
  const counts = { total: analyses.length, complete: 0, failed: 0, pending: 0 };
  analyses.forEach((a) => {
    if (a.status === 'complete') counts.complete += 1;
    else if (a.status === 'failed') counts.failed += 1;
    else counts.pending += 1;
  });
  return counts;
};

// Ranking for review: lowest reliability first (most likely to need attention),
// then analyses still running, then failed ones.
const rankAnalyses = (analyses) =>
  [...analyses].sort((a, b) => {
    const group = (x) => {
      if (x.status === 'complete' && typeof x.reliabilityScore === 'number') return 0;
      if (x.status === 'complete') return 1;
      if (x.status === 'failed') return 3;
      return 2;
    };
    const ga = group(a);
    const gb = group(b);
    if (ga !== gb) return ga - gb;
    if (ga === 0) return a.reliabilityScore - b.reliabilityScore;
    return (a.batchPosition ?? 0) - (b.batchPosition ?? 0);
  });

const createBatch = async (req, res, next) => {
  let reserved = 0;
  try {
    const files = req.files || [];
    const reports = parseReports((req.body || {}).reports);
    const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 120) : '';
    const { teamId } = req.body || {};
    const limit = maxItems();

    if (files.length < MIN_ITEMS || files.length > limit) {
      return res.status(400).json({
        success: false,
        message: `A batch needs between ${MIN_ITEMS} and ${limit} X-ray images.`,
      });
    }
    if (!reports || reports.length !== files.length) {
      return res.status(400).json({
        success: false,
        message: 'Send one report text for every image (reports must be a JSON array in the same order).',
      });
    }
    const badIndex = reports.findIndex(
      (r) => typeof r !== 'string' || r.trim().length === 0 || r.length > MAX_REPORT_LENGTH
    );
    if (badIndex !== -1) {
      return res.status(400).json({
        success: false,
        message: `Report ${badIndex + 1} is empty or longer than ${MAX_REPORT_LENGTH} characters.`,
      });
    }

    let team = null;
    if (teamId) {
      if (!(await isTeamMember(teamId, req.user._id))) {
        return res.status(403).json({ success: false, message: 'You are not a member of the selected team' });
      }
      team = teamId;
    }

    // H3 — the whole batch must fit in the storage quota
    const sizes = files.map((f) => f.size || (f.buffer ? f.buffer.length : 0));
    const totalBytes = sizes.reduce((sum, n) => sum + n, 0);
    const limitMB = req.user.storageQuotaLimit || 500;
    const usedBefore = req.user.storageQuotaUsed || 0;
    if (usedBefore + totalBytes > limitMB * BYTES_PER_MB) {
      return res.status(413).json({
        success: false,
        code: 'QUOTA_EXCEEDED',
        message: `This batch needs ${(totalBytes / BYTES_PER_MB).toFixed(1)} MB but only ${Math.max(0, (limitMB * BYTES_PER_MB - usedBefore) / BYTES_PER_MB).toFixed(1)} MB of your ${limitMB} MB quota is free.`,
      });
    }

    if (team) {
      const problem = await teamStorageProblem(team, totalBytes);
      if (problem) return res.status(413).json({ success: false, code: 'TEAM_QUOTA_EXCEEDED', message: problem });
    }

    // F36 — monthly limit
    const monthly = await reserveAnalyses(req.user, files.length);
    if (!monthly.ok) {
      return res.status(429).json({
        success: false,
        code: 'MONTHLY_LIMIT_REACHED',
        message: `This batch needs ${files.length} analyses, but you have used ${monthly.used} of your ${monthly.limit} for this month.`,
      });
    }
    reserved = files.length;

    // Upload every image first, so a failed upload does not leave half a batch
    const uploads = [];
    for (const file of files) {
      // eslint-disable-next-line no-await-in-loop
      uploads.push(await uploadImage(file.buffer));
    }

    const { effectiveRetentionDays } = await getRetentionForUser(req.user);
    const now = new Date();

    const batch = await Batch.create({
      user: req.user._id,
      name: name || null,
      team,
      totalItems: files.length,
      status: 'queued',
    });

    const analyses = await Analysis.insertMany(
      uploads.map((upload, i) => ({
        user: req.user._id,
        team,
        batch: batch._id,
        ...imageFieldsFromUpload(upload),
        imageBytes: sizes[i],
        reportSource: ['ai', 'human'].includes(req.body.reportSource) ? req.body.reportSource : 'unknown',
        originalReportText: encrypt(reports[i]),
        status: 'processing',
        expiresAt: expiryDate(now, effectiveRetentionDays),
      }))
    );

    reserved = 0; // the analyses exist now, so they count
    batch.analyses = analyses.map((a) => a._id);
    await batch.save();

    const updatedUser = await User.findByIdAndUpdate(
      req.user._id,
      { $inc: { storageQuotaUsed: totalBytes } },
      { returnDocument: 'after' }
    );
    if (updatedUser) {
      await warnIfQuotaCrossed(req.user._id, usedBefore, updatedUser.storageQuotaUsed, limitMB);
    }

    await logAction({
      actionType: 'batch_created',
      user: req.user._id,
      ipAddress: req.ip,
      details: { batchId: batch._id, items: analyses.length, team },
    });

    res.status(201).json({
      success: true,
      message: `Batch of ${analyses.length} analyses queued`,
      batch: {
        _id: batch._id,
        id: batch._id,
        name: batch.name,
        totalItems: batch.totalItems,
        status: batch.status,
        analyses: batch.analyses,
        createdAt: batch.createdAt,
      },
    });

    // Process the queue in the background, one analysis at a time
    runBatch(batch._id).catch((err) => console.error('[Batch] error:', err.message));
  } catch (error) {
    if (reserved) await releaseAnalyses(req.user, reserved).catch(() => {});
    next(error);
  }
};

const SUMMARY_FIELDS = 'status reliabilityScore claims.verdict consistencyViolations._id createdAt errorMessage batch';

const toItem = (analysis, position) => ({
  _id: analysis._id,
  status: analysis.status,
  reliabilityScore: analysis.reliabilityScore,
  hallucinationCount: (analysis.claims || []).filter((c) => c.verdict === 'hallucinated').length,
  claimCount: (analysis.claims || []).length,
  violationCount: (analysis.consistencyViolations || []).length,
  errorMessage: analysis.errorMessage || null,
  createdAt: analysis.createdAt,
  batchPosition: position,
});

// Batches with their progress, for the user's own list and the team queue (F42)
const listBatches = async (filter) => {
  const batches = await Batch.find(filter)
    .populate('user', 'fullName')
    .sort({ createdAt: -1 })
    .limit(50)
    .lean();
  const ids = batches.flatMap((b) => b.analyses);
  const analyses = await Analysis.find({ _id: { $in: ids } }).select('status batch').lean();
  const byBatch = {};
  analyses.forEach((a) => {
    const key = String(a.batch);
    (byBatch[key] = byBatch[key] || []).push(a);
  });

  return batches.map((b) => ({
      _id: b._id,
      owner: b.user?.fullName || null,
      name: b.name,
      status: b.status,
      totalItems: b.totalItems,
      createdAt: b.createdAt,
      completedAt: b.completedAt,
      progress: summarize(byBatch[String(b._id)] || []),
    }));
};

const getMyBatches = async (req, res, next) => {
  try {
    res.status(200).json({ success: true, batches: await listBatches({ user: req.user._id }) });
  } catch (error) {
    next(error);
  }
};

const getBatchById = async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ success: false, message: 'Batch not found' });
    }
    const batch = await Batch.findById(req.params.id).lean();
    const allowed =
      batch &&
      (String(batch.user) === String(req.user._id) || (batch.team && (await isTeamMember(batch.team, req.user._id))));
    if (!allowed) {
      return res.status(404).json({ success: false, message: 'Batch not found' });
    }

    // Team members only see the analyses that are still shared with the team
    const isOwner = String(batch.user) === String(req.user._id);
    const analyses = await Analysis.find({
      _id: { $in: batch.analyses },
      ...(isOwner ? {} : { team: batch.team }),
    })
      .select(SUMMARY_FIELDS)
      .lean();
    const position = new Map(batch.analyses.map((id, i) => [String(id), i + 1]));
    const items = analyses.map((a) => toItem(a, position.get(String(a._id))));

    res.status(200).json({
      success: true,
      batch: {
        _id: batch._id,
        name: batch.name,
        status: batch.status,
        totalItems: batch.totalItems,
        createdAt: batch.createdAt,
        completedAt: batch.completedAt,
        progress: summarize(items),
        // Deleted analyses are no longer listed
        items: rankAnalyses(items),
      },
    });
  } catch (error) {
    next(error);
  }
};

module.exports = { createBatch, listBatches, getMyBatches, getBatchById, rankAnalyses, summarize, parseReports };
