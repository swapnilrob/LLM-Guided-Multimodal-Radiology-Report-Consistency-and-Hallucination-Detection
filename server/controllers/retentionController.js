// F19 — data retention / auto-deletion settings.

const User = require('../models/User');
const SystemSettings = require('../models/SystemSettings');
const { logAction } = require('../utils/auditLogger');
const {
  getRetentionForUser,
  recomputeExpiryForUser,
  recomputeExpiryForAllUsers,
} = require('../services/analysisCleanupService');

const USER_OPTIONS = [7, 30, 90];

const parseDays = (value, allowed) => {
  if (value === null || value === '' || value === 0 || value === '0') return { ok: true, days: null };
  const num = Number(value);
  if (!allowed.includes(num)) return { ok: false };
  return { ok: true, days: num };
};

// GET /api/retention — the signed-in user's setting and the system policy
const getMyRetention = async (req, res, next) => {
  try {
    const retention = await getRetentionForUser(req.user);
    res.status(200).json({ success: true, ...retention, userOptions: USER_OPTIONS });
  } catch (error) {
    next(error);
  }
};

// PUT /api/retention   Body: { retentionDays: 7 | 30 | 90 | null }
const updateMyRetention = async (req, res, next) => {
  try {
    const { ok, days } = parseDays((req.body || {}).retentionDays, USER_OPTIONS);
    if (!ok) {
      return res.status(400).json({
        success: false,
        message: 'retentionDays must be 7, 30, 90 or null (keep until I delete them)',
      });
    }

    await User.updateOne({ _id: req.user._id }, { $set: { retentionDays: days } });
    const settings = await SystemSettings.getSettings();
    const systemDays = settings?.retentionDays ?? null;
    const effective = await recomputeExpiryForUser(req.user._id, days, systemDays);

    await logAction({
      actionType: 'retention_updated',
      user: req.user._id,
      ipAddress: req.ip,
      details: { retentionDays: days, effectiveRetentionDays: effective },
    });

    res.status(200).json({
      success: true,
      userRetentionDays: days,
      systemRetentionDays: systemDays,
      effectiveRetentionDays: effective,
      userOptions: USER_OPTIONS,
    });
  } catch (error) {
    next(error);
  }
};

// GET /api/admin/retention-policy
const getRetentionPolicy = async (req, res, next) => {
  try {
    const settings = await SystemSettings.getSettings();
    res.status(200).json({
      success: true,
      retentionDays: settings?.retentionDays ?? null,
      options: SystemSettings.RETENTION_OPTIONS,
    });
  } catch (error) {
    next(error);
  }
};

// PUT /api/admin/retention-policy   Body: { retentionDays: 7 | 30 | 90 | 180 | 365 | null }
const updateRetentionPolicy = async (req, res, next) => {
  try {
    const { ok, days } = parseDays((req.body || {}).retentionDays, SystemSettings.RETENTION_OPTIONS);
    if (!ok) {
      return res.status(400).json({
        success: false,
        message: `retentionDays must be one of ${SystemSettings.RETENTION_OPTIONS.join(', ')} or null (no limit)`,
      });
    }

    const settings = await SystemSettings.findOneAndUpdate(
      { key: 'global' },
      { $set: { retentionDays: days, updatedBy: req.user._id }, $setOnInsert: { key: 'global' } },
      { upsert: true, returnDocument: 'after', runValidators: true, setDefaultsOnInsert: true }
    ).lean();

    const usersUpdated = await recomputeExpiryForAllUsers(days);

    await logAction({
      actionType: 'retention_policy_updated',
      user: req.user._id,
      ipAddress: req.ip,
      details: { retentionDays: days, usersUpdated },
    });

    res.status(200).json({
      success: true,
      retentionDays: settings.retentionDays ?? null,
      options: SystemSettings.RETENTION_OPTIONS,
      usersUpdated,
    });
  } catch (error) {
    next(error);
  }
};

module.exports = { getMyRetention, updateMyRetention, getRetentionPolicy, updateRetentionPolicy, parseDays };
