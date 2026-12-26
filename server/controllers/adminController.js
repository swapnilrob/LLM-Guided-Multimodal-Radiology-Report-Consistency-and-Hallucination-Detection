const User = require('../models/User');
const AuditLog = require('../models/AuditLog');
const Analysis = require('../models/Analysis');
const Session = require('../models/Session');
const Announcement = require('../models/Announcement');
const ModelConfig = require('../models/ModelConfig');
const { logAction } = require('../utils/auditLogger');
const { notifyMany } = require('../utils/notify');
const { getIO, disconnectUserSockets } = require('../utils/realtime');

const ROLES = ['general_user', 'clinician', 'admin'];
const isSelf = (req) => String(req.params.id) === String(req.user._id);

// ── F32 — System Metrics ────────────────────────────────────
const getMetrics = async (req, res, next) => {
  try {
    const totalUsers      = await User.countDocuments();
    // Sessions that are not revoked and were used in the last 7 days
    const activeSessions  = await Session.countDocuments({
      revoked: false,
      lastActive: { $gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
    });
    const totalAnalyses   = await Analysis.countDocuments();

    // Analyses created today
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const analysesToday = await Analysis.countDocuments({
      createdAt: { $gte: startOfDay },
    });

    // Users who logged in today
    const activeToday = await User.countDocuments({
      lastLogin: { $gte: startOfDay },
    });

    // Average reliability score across completed analyses
    const scoreAgg = await Analysis.aggregate([
      { $match: { status: 'complete', reliabilityScore: { $exists: true } } },
      { $group: { _id: null, avg: { $avg: '$reliabilityScore' } } },
    ]);
    const avgReliabilityScore = scoreAgg[0]
      ? Math.round(scoreAgg[0].avg)
      : 0;

    // Server uptime in a readable format
    const uptimeSeconds = process.uptime();
    const hours   = Math.floor(uptimeSeconds / 3600);
    const minutes = Math.floor((uptimeSeconds % 3600) / 60);
    const uptime  = `${hours}h ${minutes}m`;

    res.status(200).json({
      success: true,
      data: {
        totalUsers,
        activeToday,
        activeSessions,
        totalAnalyses,
        analysesToday,
        avgReliabilityScore,
        serverStatus: 'Online',
        nodeVersion: process.version,
        uptime,
      },
    });
  } catch (error) {
    next(error);
  }
};

const escapeRegex = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ── F33 — Get All Users ─────────────────────────────────────
const getAllUsers = async (req, res, next) => {
  try {
    const { search } = req.query;

    const query = {};
    if (search) {
      query.$or = [
        { fullName: { $regex: escapeRegex(search), $options: 'i' } },
        { email:    { $regex: escapeRegex(search), $options: 'i' } },
      ];
    }

    // password and twoFactorSecret are never selected (select: false in the schema)
    const users = await User.find(query).sort({ createdAt: -1 });

    res.status(200).json({ success: true, data: users });
  } catch (error) {
    next(error);
  }
};

// ── F33 — Update User Role ──────────────────────────────────
const updateUserRole = async (req, res, next) => {
  try {
    const { role } = req.body || {};

    if (!ROLES.includes(role)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid role. Must be general_user, clinician, or admin',
      });
    }

    if (isSelf(req) && role !== 'admin') {
      return res.status(400).json({
        success: false,
        message: 'You cannot remove your own admin role',
      });
    }

    const user = await User.findByIdAndUpdate(
      req.params.id,
      { role },
      { returnDocument: 'after', runValidators: true }
    );

    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    await logAction({
      actionType: 'role_change',
      user: req.user._id,
      ipAddress: req.ip,
      details: { targetUser: req.params.id, newRole: role },
    });

    res.status(200).json({ success: true, data: user });
  } catch (error) {
    next(error);
  }
};

// ── F33 — Suspend / Unsuspend User ──────────────────────────
const suspendUser = async (req, res, next) => {
  try {
    if (isSelf(req)) {
      return res.status(400).json({ success: false, message: 'You cannot suspend your own account' });
    }

    const user = await User.findById(req.params.id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    // Toggle suspension
    const newStatus = user.accountStatus === 'active' ? 'suspended' : 'active';
    user.accountStatus = newStatus;
    await user.save();

    // C6 — a suspended user is signed out everywhere immediately
    if (newStatus === 'suspended') {
      await Session.updateMany({ user: user._id, revoked: false }, { $set: { revoked: true } });
      await disconnectUserSockets(user._id);
    }

    await logAction({
      actionType: 'user_suspended',
      user: req.user._id,
      ipAddress: req.ip,
      details: { targetUser: req.params.id, newStatus },
    });

    res.status(200).json({
      success: true,
      data: { accountStatus: newStatus },
      message: `User ${newStatus === 'suspended' ? 'suspended' : 'unsuspended'} successfully`,
    });
  } catch (error) {
    next(error);
  }
};

// ── F33 — Delete User ───────────────────────────────────────
const deleteUser = async (req, res, next) => {
  try {
    if (isSelf(req)) {
      return res.status(400).json({ success: false, message: 'You cannot delete your own account here' });
    }

    const user = await User.findByIdAndDelete(req.params.id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    // C6 — end all of the deleted user's sessions
    await Session.updateMany({ user: user._id, revoked: false }, { $set: { revoked: true } });
    await disconnectUserSockets(user._id);

    await logAction({
      actionType: 'user_deleted',
      user: req.user._id,
      ipAddress: req.ip,
      details: { deletedUser: req.params.id, email: user.email },
    });

    res.status(200).json({ success: true, message: 'User deleted successfully' });
  } catch (error) {
    next(error);
  }
};

// ── F35 — Get Audit Logs ────────────────────────────────────
const getAuditLogs = async (req, res, next) => {
  try {
    const { action, search } = req.query;
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 1000);

    const query = {};
    if (action) query.actionType = String(action);

    // The search runs in the database, so it covers the whole log and not
    // only the newest entries
    if (search) {
      const pattern = { $regex: escapeRegex(search), $options: 'i' };
      const users = await User.find({ $or: [{ fullName: pattern }, { email: pattern }] })
        .select('_id')
        .lean();
      query.$or = [
        { user: { $in: users.map((u) => u._id) } },
        { ipAddress: pattern },
        { actionType: pattern },
      ];
    }

    const logs = await AuditLog.find(query)
      .populate('user', 'fullName email')
      .sort({ createdAt: -1 })
      .limit(limit);

    res.status(200).json({ success: true, data: logs });
  } catch (error) {
    next(error);
  }
};

// ── F37 — Get Announcements ─────────────────────────────────
const getAnnouncements = async (req, res, next) => {
  try {
    const announcements = await Announcement.find()
      .sort({ createdAt: -1 });

    res.status(200).json({ success: true, data: announcements });
  } catch (error) {
    next(error);
  }
};

// ── F37 — Create Announcement ───────────────────────────────
// Body: { title, body, targetRoles?: string[], scheduledDisplayDate?, expiryDate? }
// (the older fields targetRole: 'all'|role and expiresAt are also accepted)
const createAnnouncement = async (req, res, next) => {
  try {
    const { title, body } = req.body || {};

    if (!title || !String(title).trim() || !body || !String(body).trim()) {
      return res.status(400).json({
        success: false,
        message: 'Title and body are required',
      });
    }

    // Target roles — empty list means everyone
    let targetRoles = req.body.targetRoles;
    if (!Array.isArray(targetRoles)) {
      const single = req.body.targetRole;
      targetRoles = single && single !== 'all' ? [single] : [];
    }
    targetRoles = [...new Set(targetRoles)];
    if (targetRoles.some((r) => !ROLES.includes(r))) {
      return res.status(400).json({ success: false, message: 'Invalid target role' });
    }

    const parseDate = (value) => {
      if (!value) return null;
      const d = new Date(value);
      return Number.isNaN(d.getTime()) ? undefined : d;
    };
    const scheduledDisplayDate = parseDate(req.body.scheduledDisplayDate) ?? new Date();
    let expiryDate = parseDate(req.body.expiryDate ?? req.body.expiresAt);
    if (scheduledDisplayDate === undefined || expiryDate === undefined) {
      return res.status(400).json({ success: false, message: 'Invalid date' });
    }
    if (!expiryDate) {
      // Default: visible for 7 days
      expiryDate = new Date(scheduledDisplayDate.getTime() + 7 * 24 * 60 * 60 * 1000);
    }
    if (expiryDate <= scheduledDisplayDate) {
      return res.status(400).json({
        success: false,
        message: 'The expiry date must be after the display date',
      });
    }

    const announcement = await Announcement.create({
      title: String(title).trim(),
      body: String(body).trim(),
      targetRoles,
      scheduledDisplayDate,
      expiryDate,
      createdBy: req.user._id,
    });

    await logAction({
      actionType: 'announcement_created',
      user: req.user._id,
      ipAddress: req.ip,
      details: { title: announcement.title, targetRoles },
    });

    // H5/H6 — if it is already live, notify the targeted users now
    if (scheduledDisplayDate <= new Date()) {
      const filter = { accountStatus: 'active' };
      if (targetRoles.length > 0) filter.role = { $in: targetRoles };
      const recipients = await User.find(filter).select('_id').lean();
      await notifyMany(
        recipients.map((u) => u._id),
        'announcement',
        `Announcement: ${announcement.title}`,
        null
      );
      const io = getIO();
      if (io) io.emit('announcement', { id: announcement._id });
    }

    res.status(201).json({ success: true, data: announcement });
  } catch (error) {
    next(error);
  }
};

// ── F37 — Delete Announcement ───────────────────────────────
const deleteAnnouncement = async (req, res, next) => {
  try {
    const announcement = await Announcement.findByIdAndDelete(req.params.id);
    if (!announcement) {
      return res.status(404).json({
        success: false,
        message: 'Announcement not found',
      });
    }

    res.status(200).json({
      success: true,
      message: 'Announcement deleted successfully',
    });
  } catch (error) {
    next(error);
  }
};
// ── F34 — Model Config ──────────────────────────────────────
// Stored in the ModelConfig collection and read by the pipeline on every run.
const MODEL_CONFIG_FIELDS = [
  'aiModel',
  'temperature',
  'confidenceThreshold',
  'claimExtractionEnabled',
  'hallucinationDetectionEnabled',
  'consistencyCheckEnabled',
  'correctionEnabled',
  'consistencyMode',
  'consistencyPasses',
  'consistencyMinVotes',
  'pairwiseSameRegionOnly',
  'confidenceSampling',
  'confidenceSamples',
];

// Allowed values for the choice and whole-number fields
const MODEL_CONFIG_CHOICES = {
  consistencyMode: ['sections', 'pairwise', 'both'],
  confidenceSampling: ['off', 'flagged', 'all'],
};
const MODEL_CONFIG_INTEGERS = {
  consistencyPasses: [1, 3],
  consistencyMinVotes: [1, 3],
  confidenceSamples: [3, 10],
};

const getModelConfig = async (req, res, next) => {
  try {
    const config = await ModelConfig.getConfig();
    res.status(200).json({ success: true, data: config });
  } catch (error) {
    next(error);
  }
};

const updateModelConfig = async (req, res, next) => {
  try {
    const body = req.body || {};
    const update = {};

    for (const field of MODEL_CONFIG_FIELDS) {
      if (!(field in body)) continue;
      const value = body[field];

      if (field === 'aiModel') {
        if (value === null || value === '') {
          update.aiModel = null;
        } else if (typeof value === 'string' && value.trim().length > 0 && value.length <= 200) {
          update.aiModel = value.trim();
        } else {
          return res.status(400).json({ success: false, message: 'Invalid model name' });
        }
      } else if (field === 'temperature' || field === 'confidenceThreshold') {
        if (value === null || value === '') {
          update[field] = null;
        } else {
          const num = Number(value);
          if (!Number.isFinite(num) || num < 0 || num > 1) {
            return res.status(400).json({ success: false, message: `${field} must be between 0 and 1` });
          }
          update[field] = num;
        }
      } else if (MODEL_CONFIG_CHOICES[field]) {
        if (!MODEL_CONFIG_CHOICES[field].includes(value)) {
          return res.status(400).json({
            success: false,
            message: `${field} must be one of: ${MODEL_CONFIG_CHOICES[field].join(', ')}`,
          });
        }
        update[field] = value;
      } else if (MODEL_CONFIG_INTEGERS[field]) {
        const [min, max] = MODEL_CONFIG_INTEGERS[field];
        const num = Number(value);
        if (!Number.isInteger(num) || num < min || num > max) {
          return res.status(400).json({ success: false, message: `${field} must be a whole number from ${min} to ${max}` });
        }
        update[field] = num;
      } else {
        if (typeof value !== 'boolean') {
          return res.status(400).json({ success: false, message: `${field} must be true or false` });
        }
        update[field] = value;
      }
    }

    // Votes needed can never exceed the number of passes
    const current = await ModelConfig.getConfig();
    const passes = update.consistencyPasses ?? current?.consistencyPasses ?? 1;
    const minVotes = update.consistencyMinVotes ?? current?.consistencyMinVotes ?? 1;
    if (minVotes > passes) {
      return res.status(400).json({
        success: false,
        message: 'consistencyMinVotes cannot be larger than consistencyPasses',
      });
    }

    update.updatedBy = req.user._id;

    const config = await ModelConfig.findOneAndUpdate(
      { key: 'global' },
      { $set: update, $setOnInsert: { key: 'global' } },
      { upsert: true, returnDocument: 'after', runValidators: true, setDefaultsOnInsert: true }
    ).lean();

    await logAction({
      actionType: 'model_config_updated',
      user: req.user._id,
      ipAddress: req.ip,
      details: Object.fromEntries(Object.entries(update).filter(([k]) => k !== 'updatedBy')),
    });

    res.status(200).json({ success: true, data: config });
  } catch (error) {
    next(error);
  }
};

// ── F36 — Update User Quota ─────────────────────────────────
// Body: { quotaMB } — new storage limit in MB
const updateUserQuota = async (req, res, next) => {
  try {
    const quotaMB = Number((req.body || {}).quotaMB);
    if (!Number.isInteger(quotaMB) || quotaMB < 1 || quotaMB > 100000) {
      return res.status(400).json({
        success: false,
        message: 'quotaMB must be a whole number between 1 and 100000',
      });
    }

    const user = await User.findByIdAndUpdate(
      req.params.id,
      { storageQuotaLimit: quotaMB },
      { returnDocument: 'after', runValidators: true }
    );

    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    await logAction({
      actionType: 'quota_updated',
      user: req.user._id,
      ipAddress: req.ip,
      details: { targetUser: req.params.id, quotaMB },
    });

    res.status(200).json({ success: true, data: user });
  } catch (error) {
    next(error);
  }
};

// ── F38 — Get Feedback ──────────────────────────────────────
const getFeedback = async (req, res, next) => {
  try {
    const Feedback = require('../models/Feedback');
    const feedback = await Feedback.find()
      .populate('user', 'fullName email')
      .populate('analysis', 'createdAt')
      .sort({ createdAt: -1 })
      .limit(200);

    res.status(200).json({ success: true, data: feedback });
  } catch (error) {
    next(error);
  }
};

// ── F39 — Research Export ───────────────────────────────────
// Number of claims in one analysis whose verdict is "hallucinated"
const HALLUCINATED_CLAIM_COUNT = {
  $size: {
    $filter: {
      input: { $ifNull: ['$claims', []] },
      as: 'claim',
      cond: { $eq: ['$$claim.verdict', 'hallucinated'] },
    },
  },
};

// "2026-12-25" as an end date means the whole of that day
const endOfRange = (value) =>
  new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T23:59:59.999Z` : value);

const getResearchExport = async (req, res, next) => {
  try {
    const { dateFrom, dateTo } = req.query;

    const matchStage = { status: 'complete' };
    if (dateFrom || dateTo) {
      matchStage.createdAt = {};
      if (dateFrom) matchStage.createdAt.$gte = new Date(dateFrom);
      if (dateTo)   matchStage.createdAt.$lte = endOfRange(dateTo);
    }

    const summary = await Analysis.aggregate([
      { $match: matchStage },
      {
        $group: {
          _id: null,
          totalAnalyses:              { $sum: 1 },
          avgReliabilityScore:        { $avg: '$reliabilityScore' },
          totalHallucinations:        { $sum: HALLUCINATED_CLAIM_COUNT },
          totalConsistencyViolations: { $sum: { $size: { $ifNull: ['$consistencyViolations', []] } } },
        },
      },
    ]);

    const byDate = await Analysis.aggregate([
      { $match: matchStage },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
          totalAnalyses:        { $sum: 1 },
          avgScore:             { $avg: '$reliabilityScore' },
          hallucinationsDetected:    { $sum: HALLUCINATED_CLAIM_COUNT },
          consistencyViolations:     { $sum: { $size: { $ifNull: ['$consistencyViolations', []] } } },
        },
      },
      { $sort: { _id: 1 } },
      { $project: { date: '$_id', totalAnalyses: 1, avgScore: { $round: ['$avgScore', 1] }, hallucinationsDetected: 1, consistencyViolations: 1, _id: 0 } },
    ]);

    res.status(200).json({
      success: true,
      data: {
        summary: summary[0]
          ? { ...summary[0], avgReliabilityScore: Math.round(summary[0].avgReliabilityScore), _id: undefined }
          : { totalAnalyses: 0, avgReliabilityScore: 0, totalHallucinations: 0, totalConsistencyViolations: 0 },
        byDate,
      },
    });
  } catch (error) {
    next(error);
  }
};


module.exports = {
  getMetrics,
  getAllUsers,
  updateUserRole,
  suspendUser,
  deleteUser,
  getAuditLogs,
  getAnnouncements,
  createAnnouncement,
  deleteAnnouncement,
  getModelConfig,
  updateModelConfig,
  updateUserQuota,
  getFeedback,
  getResearchExport,
};