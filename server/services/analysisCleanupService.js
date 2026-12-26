// M7 / F19 — deleting an analysis removes everything that belongs to it:
// the X-ray image in Cloudinary, comments, verdict feedback, annotations,
// share links, notifications that point to it, and its storage-quota usage.

const Analysis = require('../models/Analysis');
const User = require('../models/User');
const Comment = require('../models/Comment');
const Feedback = require('../models/Feedback');
const Annotation = require('../models/Annotation');
const Share = require('../models/Share');
const Notification = require('../models/Notification');
const Batch = require('../models/Batch');
const SystemSettings = require('../models/SystemSettings');
const { deleteImage } = require('./cloudinaryService');
const { logAction } = require('../utils/auditLogger');
const { notify } = require('../utils/notify');
const { DAY_MS, effectiveRetentionDays } = require('../utils/retention');

/**
 * Permanently deletes one analysis and all data linked to it.
 * @param {object} analysis  Analysis document (or lean object with _id, user, imageBytes, cloudinaryPublicId, batch)
 * @returns {Promise<{ imageDeleted: boolean }>}
 */
const deleteAnalysisCompletely = async (analysis) => {
  const id = analysis._id;

  const deleted = await Analysis.findByIdAndDelete(id);
  if (!deleted) return { imageDeleted: false, alreadyDeleted: true };

  await Promise.all([
    Comment.deleteMany({ analysis: id }),
    Feedback.deleteMany({ analysis: id }),
    Annotation.deleteMany({ analysis: id }),
    Share.deleteMany({ analysis: id }),
    Notification.deleteMany({ link: { $in: [`/results/${id}`, `/processing/${id}`] } }),
    deleted.batch ? Batch.updateOne({ _id: deleted.batch }, { $pull: { analyses: id } }) : null,
  ]);

  // H3 — give the storage back to the owner's quota (never below 0)
  if (deleted.imageBytes > 0) {
    await User.updateOne({ _id: deleted.user }, { $inc: { storageQuotaUsed: -deleted.imageBytes } });
    await User.updateOne(
      { _id: deleted.user, storageQuotaUsed: { $lt: 0 } },
      { $set: { storageQuotaUsed: 0 } }
    );
  }

  const imageDeleted = await deleteImage(deleted.cloudinaryPublicId, deleted.imageDelivery || 'upload');
  return { imageDeleted, alreadyDeleted: false };
};

/**
 * Sets expiresAt on a user's analyses from their effective retention period.
 * Called when the user or an admin changes a retention setting.
 */
const recomputeExpiryForUser = async (userId, userDays, systemDays) => {
  const days = effectiveRetentionDays(userDays, systemDays);
  if (!days) {
    await Analysis.updateMany({ user: userId }, { $set: { expiresAt: null } });
    return null;
  }
  // Mongoose 9 accepts an update pipeline only with updatePipeline: true
  await Analysis.updateMany(
    { user: userId },
    [{ $set: { expiresAt: { $add: ['$createdAt', days * DAY_MS] } } }],
    { updatePipeline: true }
  );
  return days;
};

/** Re-applies the system policy to every user (after an admin changes it). */
const recomputeExpiryForAllUsers = async (systemDays) => {
  const users = await User.find({}).select('_id retentionDays').lean();
  for (const user of users) {
    // eslint-disable-next-line no-await-in-loop
    await recomputeExpiryForUser(user._id, user.retentionDays ?? null, systemDays);
  }
  return users.length;
};

/**
 * Deletes every analysis whose expiresAt has passed. Run on a timer.
 * Analyses still being processed are skipped until they finish.
 */
const purgeExpiredAnalyses = async ({ now = new Date(), limit = 200 } = {}) => {
  const expired = await Analysis.find({
    expiresAt: { $ne: null, $lte: now },
    status: { $in: ['complete', 'failed'] },
  })
    .select('_id user imageBytes cloudinaryPublicId batch')
    .limit(limit)
    .lean();

  const perUser = {};
  for (const analysis of expired) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const result = await deleteAnalysisCompletely(analysis);
      if (result.alreadyDeleted) continue;
      perUser[analysis.user] = (perUser[analysis.user] || 0) + 1;
      // eslint-disable-next-line no-await-in-loop
      await logAction({
        actionType: 'analysis_auto_deleted',
        user: analysis.user,
        details: { analysisId: analysis._id, imageDeleted: result.imageDeleted, reason: 'retention_policy' },
      });
    } catch (error) {
      console.error(`[Retention] Could not delete analysis ${analysis._id}:`, error.message);
    }
  }

  for (const [userId, count] of Object.entries(perUser)) {
    // eslint-disable-next-line no-await-in-loop
    await notify(
      userId,
      'data_deleted',
      `${count} analys${count === 1 ? 'is was' : 'es were'} deleted automatically under your data retention setting.`,
      '/settings'
    );
  }

  return Object.values(perUser).reduce((sum, n) => sum + n, 0);
};

/** Effective retention for one user, reading the system policy. */
const getRetentionForUser = async (user) => {
  const settings = await SystemSettings.getSettings();
  const systemDays = settings?.retentionDays ?? null;
  const userDays = user?.retentionDays ?? null;
  return {
    userRetentionDays: userDays,
    systemRetentionDays: systemDays,
    effectiveRetentionDays: effectiveRetentionDays(userDays, systemDays),
  };
};

module.exports = {
  deleteAnalysisCompletely,
  recomputeExpiryForUser,
  recomputeExpiryForAllUsers,
  purgeExpiredAnalyses,
  getRetentionForUser,
};
