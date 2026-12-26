const mongoose = require('mongoose');
const Analysis = require('../models/Analysis');
const User = require('../models/User');
const Team = require('../models/Team');
const { uploadImage } = require('../services/cloudinaryService');
const { encrypt, decrypt } = require('../utils/encryption');
const { logAction } = require('../utils/auditLogger');
const { runPipeline } = require('../services/pipelineService');
const { canAccessAnalysis } = require('../utils/accessControl');
const { getImageUrl, imageFieldsFromUpload } = require('../utils/imageAccess');
const { serializeAnalysis } = require('../utils/serializeAnalysis');
const { notify } = require('../utils/notify');
const { expiryDate } = require('../utils/retention');
const { reserveAnalyses, releaseAnalyses, teamStorageProblem } = require('../services/quotaService');
const { buildAnalysisExport } = require('../services/exportService');
const { deleteAnalysisCompletely, getRetentionForUser } = require('../services/analysisCleanupService');

const BYTES_PER_MB = 1024 * 1024;
const QUOTA_WARNING_LEVELS = [95, 80]; // percent, highest first
const MAX_FINAL_REPORT_LENGTH = 20000;

// True if userId is listed in the team's members
const isTeamMember = async (teamId, userId) => {
  if (!mongoose.isValidObjectId(teamId)) return false;
  return !!(await Team.exists({ _id: teamId, 'members.user': userId }));
};

// H3 — notify the user the first time an upload takes them past 80% / 95%
const warnIfQuotaCrossed = async (userId, usedBefore, usedAfter, limitMB) => {
  const limitBytes = limitMB * BYTES_PER_MB;
  if (!limitBytes) return;
  const before = (usedBefore / limitBytes) * 100;
  const after = (usedAfter / limitBytes) * 100;
  const level = QUOTA_WARNING_LEVELS.find((l) => before < l && after >= l);
  if (level) {
    await notify(
      userId,
      'quota_warning',
      `You have used ${Math.floor(after)}% of your ${limitMB} MB storage quota.`,
      '/settings'
    );
  }
};

// --- Create a new analysis (upload image + report text) ---
// multipart/form-data: image (file), reportText, teamId (optional),
//                      reportSource: 'ai' | 'human' (optional)
const createAnalysis = async (req, res, next) => {
  let reserved = false;
  try {
    // 1. Validate that a report text was provided
    const { reportText, teamId } = req.body || {};
    if (!reportText || reportText.trim().length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Report text is required',
      });
    }

    // 2. Validate that an image file was uploaded
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: 'An X-ray image file is required',
      });
    }

    // 3. Optional team (H7) — the uploader must be a member
    let team = null;
    if (teamId) {
      if (!(await isTeamMember(teamId, req.user._id))) {
        return res.status(403).json({
          success: false,
          message: 'You are not a member of the selected team',
        });
      }
      team = teamId;
    }

    // 4. Storage quota (H3)
    const fileBytes = req.file.size || (req.file.buffer ? req.file.buffer.length : 0);
    const limitMB = req.user.storageQuotaLimit || 500;
    const usedBefore = req.user.storageQuotaUsed || 0;
    if (usedBefore + fileBytes > limitMB * BYTES_PER_MB) {
      return res.status(413).json({
        success: false,
        code: 'QUOTA_EXCEEDED',
        message: `Storage quota exceeded. You have used ${(usedBefore / BYTES_PER_MB).toFixed(1)} MB of ${limitMB} MB. Delete old analyses or ask an admin for more space.`,
      });
    }

    if (team) {
      const problem = await teamStorageProblem(team, fileBytes);
      if (problem) return res.status(413).json({ success: false, code: 'TEAM_QUOTA_EXCEEDED', message: problem });
    }

    // F36 — monthly limit
    const monthly = await reserveAnalyses(req.user, 1);
    if (!monthly.ok) {
      return res.status(429).json({
        success: false,
        code: 'MONTHLY_LIMIT_REACHED',
        message: `You have used ${monthly.used} of your ${monthly.limit} analyses for this month.`,
      });
    }
    reserved = true;

    // 5. Upload the image to Cloudinary
    const uploadResult = await uploadImage(req.file.buffer);

    // 6. Create the Analysis document (report text is stored encrypted).
    //    F19 — expiresAt follows the user's / system retention period.
    const { effectiveRetentionDays } = await getRetentionForUser(req.user);
    const analysis = await Analysis.create({
      user: req.user._id,
      team,
      ...imageFieldsFromUpload(uploadResult),
      imageBytes: fileBytes,
      reportSource: ['ai', 'human'].includes(req.body.reportSource) ? req.body.reportSource : 'unknown',
      originalReportText: encrypt(reportText),
      status: 'processing',
      expiresAt: expiryDate(new Date(), effectiveRetentionDays),
    });

    reserved = false; // the analysis exists now, so it counts

    // 7. Count the image against the user's quota
    const updatedUser = await User.findByIdAndUpdate(
      req.user._id,
      { $inc: { storageQuotaUsed: fileBytes } },
      { returnDocument: 'after' }
    );
    if (updatedUser) {
      await warnIfQuotaCrossed(req.user._id, usedBefore, updatedUser.storageQuotaUsed, limitMB);
    }

    // 8. Log the action
    await logAction({
      actionType: 'analysis_created',
      user: req.user._id,
      ipAddress: req.ip,
      details: { analysisId: analysis._id, team },
    });

    // 9. Respond (both _id and id, for older client code)
    res.status(201).json({
      success: true,
      message: 'Analysis created and queued for processing',
      analysis: {
        _id: analysis._id,
        id: analysis._id,
        imageUrl: getImageUrl(analysis),
        status: analysis.status,
        team: analysis.team,
        expiresAt: analysis.expiresAt,
        createdAt: analysis.createdAt,
      },
    });

    // Run the AI pipeline in the background (not awaited)
    runPipeline(analysis._id).catch((err) => {
      console.error('Pipeline error:', err.message);
    });
  } catch (error) {
    if (reserved) await releaseAnalyses(req.user, 1).catch(() => {});
    next(error);
  }
};

// Report text for the list pages. One unreadable record (e.g. saved with an
// older encryption key) must not break the whole list.
const readReportText = (encrypted) => {
  try {
    return encrypted ? decrypt(encrypted) : '';
  } catch {
    return '';
  }
};

// --- Get all analyses of the logged-in user ---
// Each item has the report text and the claim verdicts, which the Dashboard,
// History and Analytics pages use for excerpts, search and hallucination counts.
const getMyAnalyses = async (req, res, next) => {
  try {
    const analyses = await Analysis.find({ user: req.user._id })
      .select(
        'user team batch status reliabilityScore reportSource originalReportText claims._id claims.verdict claims.anatomicalRegion claims.locationCheck.status consistencyViolations._id errorMessage expiresAt createdAt updatedAt'
      )
      .populate('team', 'name')
      .sort({ createdAt: -1 })
      .lean();

    res.status(200).json({
      success: true,
      count: analyses.length,
      analyses: analyses.map(({ originalReportText, ...analysis }) => ({
        ...analysis,
        reportText: readReportText(originalReportText),
      })),
    });
  } catch (error) {
    next(error);
  }
};

// --- Get a single analysis with full details ---
// The owner, members of its team, and users it was shared with can open it (H7, C5).
const getAnalysisById = async (req, res, next) => {
  try {
    const access = await canAccessAnalysis(req.user, req.params.id);
    if (!access) {
      return res.status(404).json({
        success: false,
        message: 'Analysis not found',
      });
    }

    const { analysis, role, canWrite } = access;
    await analysis.populate([
      { path: 'team', select: 'name' },
      { path: 'user', select: 'fullName email' },
      { path: 'clinicianDecision.decidedBy', select: 'fullName' },
    ]);

    res.status(200).json({
      success: true,
      analysis: serializeAnalysis(analysis),
      access: {
        role, // 'owner' | 'team' | 'shared'
        canWrite, // comments, feedback, annotations
        canDecide: role === 'owner', // Accept / Overrule / Mark as Valid
        canManage: role === 'owner', // share, delete, change team
      },
    });
  } catch (error) {
    next(error);
  }
};

// --- F12: everything about one analysis, including its audit trail ---
// GET /api/analyses/:id/export   (owner and team members)
const exportAnalysis = async (req, res, next) => {
  try {
    const access = await canAccessAnalysis(req.user, req.params.id);
    if (!access || access.role === 'shared') {
      return res.status(404).json({ success: false, message: 'Analysis not found' });
    }
    await access.analysis.populate([
      { path: 'team', select: 'name' },
      { path: 'user', select: 'fullName email' },
      { path: 'clinicianDecision.decidedBy', select: 'fullName' },
    ]);
    const data = await buildAnalysisExport(access.analysis);
    await logAction({
      actionType: 'analysis_exported',
      user: req.user._id,
      ipAddress: req.ip,
      details: { analysisId: access.analysis._id },
    });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    return next(error);
  }
};

// --- H1 / F10: record the clinician's decision on the AI correction ---
// PATCH /api/analyses/:id/decision
// Body: { action: 'accepted' | 'overruled' | 'marked_valid', finalReportText?, note? }
//   accepted     → the AI corrected draft becomes the final report
//   overruled    → finalReportText (the clinician's own edit) becomes the final report
//   marked_valid → the AI flags are rejected; the original report is kept as final
const updateDecision = async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ success: false, message: 'Analysis not found' });
    }

    const analysis = await Analysis.findOne({ _id: req.params.id, user: req.user._id });
    if (!analysis) {
      return res.status(404).json({ success: false, message: 'Analysis not found' });
    }

    if (analysis.status !== 'complete') {
      return res.status(409).json({
        success: false,
        message: 'A decision can only be recorded after the analysis is complete',
      });
    }

    const { action, finalReportText, note } = req.body || {};
    let finalText;

    if (action === 'accepted') {
      if (!analysis.correctedReportText) {
        return res.status(400).json({
          success: false,
          message: 'There is no AI corrected draft to accept for this analysis',
        });
      }
      finalText = analysis.correctedReportText;
    } else if (action === 'overruled') {
      if (typeof finalReportText !== 'string' || finalReportText.trim().length === 0) {
        return res.status(400).json({
          success: false,
          message: 'The edited report text is required',
        });
      }
      finalText = finalReportText.trim();
    } else if (action === 'marked_valid') {
      finalText = decrypt(analysis.originalReportText);
    } else {
      return res.status(400).json({
        success: false,
        message: 'action must be accepted, overruled or marked_valid',
      });
    }

    if (finalText.length > MAX_FINAL_REPORT_LENGTH) {
      return res.status(400).json({
        success: false,
        message: `The final report is limited to ${MAX_FINAL_REPORT_LENGTH} characters`,
      });
    }

    const previousAction = analysis.clinicianDecision?.action || null;
    analysis.clinicianDecision = {
      action,
      finalReportText: encrypt(finalText),
      note: typeof note === 'string' && note.trim() ? note.trim().slice(0, 2000) : null,
      decidedBy: req.user._id,
      decidedAt: new Date(),
    };
    await analysis.save();

    await logAction({
      actionType: 'clinician_decision',
      user: req.user._id,
      ipAddress: req.ip,
      details: { analysisId: analysis._id, action, previousAction },
    });

    await analysis.populate([
      { path: 'team', select: 'name' },
      { path: 'user', select: 'fullName email' },
      { path: 'clinicianDecision.decidedBy', select: 'fullName' },
    ]);

    res.status(200).json({
      success: true,
      message: 'Decision saved',
      analysis: serializeAnalysis(analysis),
    });
  } catch (error) {
    next(error);
  }
};

// --- H7: add an analysis to a team, or remove it from its team ---
// PATCH /api/analyses/:id/team   Body: { teamId: '<id>' | null }
const updateAnalysisTeam = async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ success: false, message: 'Analysis not found' });
    }
    const analysis = await Analysis.findOne({ _id: req.params.id, user: req.user._id });
    if (!analysis) {
      return res.status(404).json({ success: false, message: 'Analysis not found' });
    }

    const { teamId } = req.body || {};
    if (teamId) {
      if (!(await isTeamMember(teamId, req.user._id))) {
        return res.status(403).json({
          success: false,
          message: 'You are not a member of the selected team',
        });
      }
      if (String(analysis.team || '') !== String(teamId)) {
        const problem = await teamStorageProblem(teamId, analysis.imageBytes || 0);
        if (problem) return res.status(413).json({ success: false, code: 'TEAM_QUOTA_EXCEEDED', message: problem });
      }
      analysis.team = teamId;
    } else {
      analysis.team = null;
    }
    await analysis.save();
    await analysis.populate('team', 'name');

    await logAction({
      actionType: 'analysis_team_changed',
      user: req.user._id,
      ipAddress: req.ip,
      details: { analysisId: analysis._id, teamId: teamId || null },
    });

    res.status(200).json({ success: true, team: analysis.team });
  } catch (error) {
    next(error);
  }
};

// --- Delete an analysis (owner only) ---
// M7 — also removes the image, comments, feedback, annotations, share links
// and notifications that belong to it, and frees the storage quota.
const deleteAnalysis = async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ success: false, message: 'Analysis not found' });
    }
    const analysis = await Analysis.findOne({
      _id: req.params.id,
      user: req.user._id,
    }).select('_id user imageBytes cloudinaryPublicId batch');

    if (!analysis) {
      return res.status(404).json({
        success: false,
        message: 'Analysis not found',
      });
    }

    const { imageDeleted } = await deleteAnalysisCompletely(analysis);

    await logAction({
      actionType: 'analysis_deleted',
      user: req.user._id,
      ipAddress: req.ip,
      details: { analysisId: req.params.id, imageDeleted },
    });

    res.status(200).json({
      success: true,
      message: 'Analysis deleted successfully',
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  isTeamMember,
  warnIfQuotaCrossed,
  createAnalysis,
  getMyAnalyses,
  getAnalysisById,
  exportAnalysis,
  updateDecision,
  updateAnalysisTeam,
  deleteAnalysis,
};
