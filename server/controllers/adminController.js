const User = require('../models/User');
const AuditLog = require('../models/AuditLog');
const Analysis = require('../models/Analysis');
const Session = require('../models/Session');
const Announcement = require('../models/Announcement');
const ModelConfig = require('../models/ModelConfig');
const { logAction } = require('../utils/auditLogger');
const { notifyMany } = require('../utils/notify');
const mongoose = require('mongoose');
const Batch = require('../models/Batch');
const Feedback = require('../models/Feedback');
const Team = require('../models/Team');
const { deleteAccount, endSessions } = require('../services/accountService');
const { encrypt } = require('../utils/encryption');
const { sendEmail, clientUrl } = require('../utils/mailer');
const { getIO } = require('../utils/realtime');
const { randomToken, sha256 } = require('../utils/secrets');
const { getSystemHealth } = require('../utils/systemHealth');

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

    // F32 — analyses waiting or running. Ones without progress for an hour were
    // interrupted (e.g. by a restart) and are not counted.
    const [queueDepth, activeBatches, health] = await Promise.all([
      Analysis.countDocuments({
        status: { $nin: ['complete', 'failed'] },
        updatedAt: { $gte: new Date(Date.now() - 60 * 60 * 1000) },
      }),
      Batch.countDocuments({
        status: { $ne: 'complete' },
        updatedAt: { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
      }),
      getSystemHealth(),
    ]);

    res.status(200).json({
      success: true,
      data: {
        queueDepth,
        activeBatches,
        ...health,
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
    const { search, role } = req.query;

    const query = {};
    if (ROLES.includes(role)) query.role = role;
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
    if (newStatus === 'suspended') await endSessions(user._id);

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

    // M16 — also removes their analyses, X-rays, comments links and team places
    const result = await deleteAccount(req.params.id);
    if (!result) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    await logAction({
      actionType: 'user_deleted',
      user: req.user._id,
      ipAddress: req.ip,
      details: { deletedUser: req.params.id, email: result.user.email, analyses: result.analyses },
    });

    res.status(200).json({ success: true, message: 'User deleted successfully' });
  } catch (error) {
    next(error);
  }
};

// ── F33 — Bulk actions ──────────────────────────────────────
// POST /api/admin/users/bulk   Body: { userIds: [...], action: 'suspend' | 'activate' | 'delete' }
const bulkUserAction = async (req, res, next) => {
  try {
    const { userIds, action } = req.body || {};
    if (!['suspend', 'activate', 'delete'].includes(action)) {
      return res.status(400).json({ success: false, message: 'action must be suspend, activate or delete' });
    }
    if (!Array.isArray(userIds) || userIds.length === 0 || userIds.length > 200) {
      return res.status(400).json({ success: false, message: 'Choose between 1 and 200 users' });
    }
    const ids = [...new Set(userIds.map(String))].filter(
      (id) => mongoose.isValidObjectId(id) && id !== String(req.user._id) // never yourself
    );

    let changed = 0;
    for (const id of ids) {
      if (action === 'delete') {
        if (await deleteAccount(id)) changed += 1;
      } else {
        const accountStatus = action === 'suspend' ? 'suspended' : 'active';
        const result = await User.updateOne({ _id: id, accountStatus: { $ne: accountStatus } }, { $set: { accountStatus } });
        changed += result.modifiedCount || 0;
        if (action === 'suspend') await endSessions(id);
      }
    }
    await logAction({
      actionType: `users_bulk_${action}`,
      user: req.user._id,
      ipAddress: req.ip,
      details: { userIds: ids, changed },
    });
    return res.status(200).json({ success: true, changed, skipped: userIds.length - changed });
  } catch (error) {
    return next(error);
  }
};

// ── F33 — What one user did ─────────────────────────────────
const getUserActivity = async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    const [activity, analyses] = await Promise.all([
      AuditLog.find({ user: req.params.id }).sort({ createdAt: -1 }).limit(100).lean(),
      Analysis.countDocuments({ user: req.params.id }),
    ]);
    return res.status(200).json({ success: true, analyses, activity });
  } catch (error) {
    return next(error);
  }
};

// ── F33 — Password reset ────────────────────────────────────
// Creates a link that works once, for an hour. It is emailed to the user; when
// email is not set up, the admin gets the link and passes it on.
const resetUserPassword = async (req, res, next) => {
  try {
    const token = randomToken();
    const user = await User.findByIdAndUpdate(
      req.params.id,
      { $set: { passwordReset: { hash: sha256(token), expiresAt: new Date(Date.now() + 60 * 60 * 1000) } } },
      { returnDocument: 'after' }
    );
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });

    const path = `/reset-password/${token}`;
    const emailed = await sendEmail({
      to: user.email,
      subject: 'Set a new password',
      message: 'An administrator started a password reset for your account. The link works once, for one hour.',
      link: path,
      linkText: 'Set a new password',
    });
    await logAction({
      actionType: 'password_reset_started',
      user: req.user._id,
      ipAddress: req.ip,
      details: { targetUser: user._id, emailed },
    });
    return res.status(200).json({ success: true, emailed, ...(emailed ? {} : { link: clientUrl(path) }) });
  } catch (error) {
    return next(error);
  }
};

// ── F35 — Get Audit Logs ────────────────────────────────────
const getAuditLogs = async (req, res, next) => {
  try {
    const { action, search, ip, dateFrom, dateTo } = req.query;
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 5000);
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);

    const query = {};
    if (action) query.actionType = String(action);
    if (ip) query.ipAddress = { $regex: escapeRegex(ip), $options: 'i' };
    if (dateFrom || dateTo) {
      query.createdAt = {};
      if (dateFrom) query.createdAt.$gte = new Date(dateFrom);
      if (dateTo) query.createdAt.$lte = endOfRange(dateTo);
    }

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

    const [logs, total] = await Promise.all([
      AuditLog.find(query)
        .populate({ path: 'user', select: 'fullName email', model: User })
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
      AuditLog.countDocuments(query),
    ]);

    res.status(200).json({ success: true, data: logs, total, page, pages: Math.max(1, Math.ceil(total / limit)) });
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
  'locationCheckEnabled',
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

    // F34 — provider key: a new value replaces it, an empty one removes it
    if ('providerKey' in body) {
      const key = typeof body.providerKey === 'string' ? body.providerKey.trim() : '';
      if (key && (key.length < 20 || key.length > 300 || /\s/.test(key))) {
        return res.status(400).json({ success: false, message: 'That does not look like an API key' });
      }
      update.providerKeyEncrypted = key ? encrypt(key) : null;
      update.providerKeyLast4 = key ? key.slice(-4) : null;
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
    delete config.providerKeyEncrypted;

    await logAction({
      actionType: 'model_config_updated',
      user: req.user._id,
      ipAddress: req.ip,
      details: Object.fromEntries(Object.entries(update).filter(([k]) => !['updatedBy', 'providerKeyEncrypted'].includes(k))),
    });

    res.status(200).json({ success: true, data: config });
  } catch (error) {
    next(error);
  }
};

// ── F36 — Quotas ────────────────────────────────────────────
// Reads { quotaMB?, monthlyAnalyses? } from a request body.
// monthlyAnalyses: null removes the user's own limit.
const parseQuota = (body = {}) => {
  const changes = {};
  if (body.quotaMB !== undefined) {
    const quotaMB = Number(body.quotaMB);
    if (!Number.isInteger(quotaMB) || quotaMB < 1 || quotaMB > 100000) {
      return { error: 'quotaMB must be a whole number between 1 and 100000' };
    }
    changes.storageQuotaLimit = quotaMB;
  }
  if (body.monthlyAnalyses !== undefined) {
    if (body.monthlyAnalyses === null) {
      changes.monthlyAnalysisLimit = null;
    } else {
      const monthly = Number(body.monthlyAnalyses);
      if (!Number.isInteger(monthly) || monthly < 1 || monthly > 100000) {
        return { error: 'monthlyAnalyses must be a whole number between 1 and 100000, or null for no limit' };
      }
      changes.monthlyAnalysisLimit = monthly;
    }
  }
  if (Object.keys(changes).length === 0) return { error: 'Send quotaMB, monthlyAnalyses or both' };
  return { changes };
};

// PATCH /api/admin/users/:id/quota
const updateUserQuota = async (req, res, next) => {
  try {
    const { changes, error } = parseQuota(req.body);
    if (error) return res.status(400).json({ success: false, message: error });

    const user = await User.findByIdAndUpdate(
      req.params.id,
      { $set: changes },
      { returnDocument: 'after', runValidators: true }
    );
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    await logAction({
      actionType: 'quota_updated',
      user: req.user._id,
      ipAddress: req.ip,
      details: { targetUser: req.params.id, ...changes },
    });
    return res.status(200).json({ success: true, data: user });
  } catch (error) {
    return next(error);
  }
};

// PATCH /api/admin/quotas/role   Body: { role, quotaMB?, monthlyAnalyses? }
const updateRoleQuota = async (req, res, next) => {
  try {
    const { role } = req.body || {};
    if (!ROLES.includes(role)) return res.status(400).json({ success: false, message: 'Unknown role' });
    const { changes, error } = parseQuota(req.body);
    if (error) return res.status(400).json({ success: false, message: error });
    const result = await User.updateMany({ role }, { $set: changes });
    await logAction({
      actionType: 'quota_updated',
      user: req.user._id,
      ipAddress: req.ip,
      details: { role, users: result.matchedCount, ...changes },
    });
    return res.status(200).json({ success: true, users: result.matchedCount });
  } catch (error) {
    return next(error);
  }
};

// F42 — shared storage of the teams
const getTeamQuotas = async (req, res, next) => {
  try {
    const [teams, usage] = await Promise.all([
      Team.find().select('name members sharedStorageQuota').sort({ name: 1 }).lean(),
      Analysis.aggregate([
        { $match: { team: { $ne: null } } },
        { $group: { _id: '$team', bytes: { $sum: '$imageBytes' } } },
      ]),
    ]);
    const used = new Map(usage.map((u) => [String(u._id), u.bytes]));
    res.status(200).json({
      success: true,
      data: teams.map((t) => ({
        _id: t._id,
        name: t.name,
        members: t.members.length,
        quotaMB: t.sharedStorageQuota,
        usedBytes: used.get(String(t._id)) || 0,
      })),
    });
  } catch (error) {
    next(error);
  }
};

const updateTeamQuota = async (req, res, next) => {
  try {
    const { changes, error } = parseQuota({ quotaMB: (req.body || {}).quotaMB });
    if (error) return res.status(400).json({ success: false, message: error });
    const team = await Team.findByIdAndUpdate(
      req.params.id,
      { $set: { sharedStorageQuota: changes.storageQuotaLimit } },
      { returnDocument: 'after' }
    );
    if (!team) return res.status(404).json({ success: false, message: 'Team not found' });
    await logAction({
      actionType: 'quota_updated',
      user: req.user._id,
      ipAddress: req.ip,
      details: { team: team._id, quotaMB: team.sharedStorageQuota },
    });
    return res.status(200).json({ success: true, quotaMB: team.sharedStorageQuota });
  } catch (error) {
    return next(error);
  }
};

// ── F38 — Get Feedback ──────────────────────────────────────
const getFeedback = async (req, res, next) => {
  try {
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

// ── F44 — How often users agree with the AI ─────────────────
const getFeedbackStats = async (req, res, next) => {
  try {
    const agreed = { $sum: { $cond: [{ $eq: ['$verdict', 'thumbs_up'] }, 1, 0] } };
    const [result] = await Feedback.aggregate([
      { $lookup: { from: Analysis.collection.name, localField: 'analysis', foreignField: '_id', as: 'analysis' } },
      { $unwind: '$analysis' },
      {
        $set: {
          claim: {
            $first: { $filter: { input: '$analysis.claims', as: 'c', cond: { $eq: ['$$c._id', '$claimId'] } } },
          },
        },
      },
      { $match: { claim: { $ne: null } } },
      {
        $facet: {
          total: [{ $group: { _id: null, total: { $sum: 1 }, agreed } }],
          byVerdict: [{ $group: { _id: '$claim.verdict', total: { $sum: 1 }, agreed } }, { $sort: { _id: 1 } }],
          byRegion: [
            { $group: { _id: { $toLower: { $ifNull: ['$claim.anatomicalRegion', 'not stated'] } }, total: { $sum: 1 }, agreed } },
            { $set: { disputed: { $subtract: ['$total', '$agreed'] } } },
            { $match: { disputed: { $gt: 0 } } },
            { $sort: { disputed: -1, _id: 1 } },
            { $limit: 10 },
          ],
          byMonth: [
            { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$createdAt' } }, total: { $sum: 1 }, agreed } },
            { $sort: { _id: 1 } },
          ],
        },
      },
    ]);
    const rate = ({ _id, total, agreed: yes }) => ({
      name: _id,
      total,
      agreed: yes,
      disputed: total - yes,
      agreementPercent: Math.round((yes / total) * 100),
    });
    res.status(200).json({
      success: true,
      data: {
        overall: result.total[0] ? rate(result.total[0]) : { total: 0, agreed: 0, disputed: 0, agreementPercent: null },
        byVerdict: result.byVerdict.map(rate),
        mostDisputedRegions: result.byRegion.map(rate),
        byMonth: result.byMonth.map(rate),
      },
    });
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
          withViolation: { $sum: { $cond: [{ $gt: [{ $size: { $ifNull: ['$consistencyViolations', []] } }, 0] }, 1, 0] } },
        },
      },
      { $sort: { _id: 1 } },
      { $project: { date: '$_id', totalAnalyses: 1, avgScore: { $round: ['$avgScore', 1] }, hallucinationsDetected: 1, consistencyViolations: 1, violationRatePercent: { $round: [{ $multiply: [{ $divide: ['$withViolation', '$totalAnalyses'] }, 100] }, 1] }, _id: 0 } },
    ]);

    // Hallucinations by type (the anatomical region they are about) and scores by
    // who wrote the report. Only counts leave the server: no names, texts or ids.
    const [byRegion, bySource] = await Promise.all([
      Analysis.aggregate([
        { $match: matchStage },
        { $unwind: '$claims' },
        { $match: { 'claims.verdict': 'hallucinated' } },
        { $group: { _id: { $toLower: { $ifNull: ['$claims.anatomicalRegion', 'not stated'] } }, hallucinations: { $sum: 1 } } },
        { $sort: { hallucinations: -1, _id: 1 } },
        { $project: { _id: 0, region: '$_id', hallucinations: 1 } },
      ]),
      Analysis.aggregate([
        { $match: matchStage },
        {
          $group: {
            _id: { $ifNull: ['$reportSource', 'unknown'] },
            totalAnalyses: { $sum: 1 },
            avgScore: { $avg: '$reliabilityScore' },
            withViolation: {
              $sum: { $cond: [{ $gt: [{ $size: { $ifNull: ['$consistencyViolations', []] } }, 0] }, 1, 0] },
            },
          },
        },
        { $sort: { _id: 1 } },
        {
          $project: {
            _id: 0,
            source: '$_id',
            totalAnalyses: 1,
            avgScore: { $round: ['$avgScore', 1] },
            violationRatePercent: { $round: [{ $multiply: [{ $divide: ['$withViolation', '$totalAnalyses'] }, 100] }, 1] },
          },
        },
      ]),
    ]);

    res.status(200).json({
      success: true,
      data: {
        summary: summary[0]
          ? { ...summary[0], avgReliabilityScore: Math.round(summary[0].avgReliabilityScore), _id: undefined }
          : { totalAnalyses: 0, avgReliabilityScore: 0, totalHallucinations: 0, totalConsistencyViolations: 0 },
        byDate,
        byRegion,
        bySource,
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
  bulkUserAction,
  getUserActivity,
  resetUserPassword,
  getAuditLogs,
  getAnnouncements,
  createAnnouncement,
  deleteAnnouncement,
  getModelConfig,
  updateModelConfig,
  updateUserQuota,
  updateRoleQuota,
  getTeamQuotas,
  updateTeamQuota,
  getFeedback,
  getFeedbackStats,
  getResearchExport,
};