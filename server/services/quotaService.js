// F36 / F42 — monthly analysis limits and the shared storage of a team.
const mongoose = require('mongoose');
const Analysis = require('../models/Analysis');
const Team = require('../models/Team');
const User = require('../models/User');
const { notify } = require('../utils/notify');

const BYTES_PER_MB = 1024 * 1024;
const WARNING_LEVELS = [95, 80]; // percent, highest first

const currentMonth = (now = new Date()) => now.toISOString().slice(0, 7);

/** The level (80 or 95) that was passed by going from `before` to `after`, or undefined. */
const crossedLevel = (before, after, limit) =>
  limit > 0
    ? WARNING_LEVELS.find((level) => (before / limit) * 100 < level && (after / limit) * 100 >= level)
    : undefined;

/** Analyses this user may start per month, or null for no limit. */
const monthlyLimitOf = (user) => {
  if (user.monthlyAnalysisLimit) return user.monthlyAnalysisLimit;
  const fallback = Number(process.env.DEFAULT_MONTHLY_ANALYSES);
  return Number.isInteger(fallback) && fallback > 0 ? fallback : null;
};

const monthlyUsageOf = (user) =>
  user.analysisUsage?.month === currentMonth() ? user.analysisUsage.count : 0;

/**
 * Counts `n` new analyses for the user, in one database step so that several
 * uploads at the same time cannot pass the limit together.
 * @returns {Promise<{ ok: boolean, used: number, limit: number|null }>}
 */
const reserveAnalyses = async (user, n = 1) => {
  const month = currentMonth();
  const limit = monthlyLimitOf(user);
  if (limit && n > limit) return { ok: false, used: monthlyUsageOf(user), limit };

  // First use this month: start the counter again
  await User.updateOne(
    { _id: user._id, 'analysisUsage.month': { $ne: month } },
    { $set: { analysisUsage: { month, count: 0 } } }
  );
  const updated = await User.findOneAndUpdate(
    { _id: user._id, ...(limit ? { 'analysisUsage.count': { $lte: limit - n } } : {}) },
    { $inc: { 'analysisUsage.count': n } },
    { returnDocument: 'after' }
  );
  if (!updated) return { ok: false, used: monthlyUsageOf(user), limit };

  const used = updated.analysisUsage.count;
  if (crossedLevel(used - n, used, limit)) {
    await notify(
      user._id,
      'quota_warning',
      `You have used ${used} of your ${limit} analyses for this month.`,
      '/settings'
    );
  }
  return { ok: true, used, limit };
};

/** Gives analyses back when the upload failed afterwards. */
const releaseAnalyses = (user, n = 1) =>
  User.updateOne(
    { _id: user._id, 'analysisUsage.month': currentMonth(), 'analysisUsage.count': { $gte: n } },
    { $inc: { 'analysisUsage.count': -n } }
  );

/** Bytes of all X-rays that belong to a team. */
const teamUsedBytes = async (teamId) => {
  const [row] = await Analysis.aggregate([
    { $match: { team: new mongoose.Types.ObjectId(String(teamId)) } },
    { $group: { _id: null, bytes: { $sum: '$imageBytes' } } },
  ]);
  return row?.bytes || 0;
};

/**
 * Checks that `bytes` more fit in the team's shared storage.
 * @returns {Promise<string|null>} an error message, or null when it fits
 */
const teamStorageProblem = async (teamId, bytes) => {
  const team = await Team.findById(teamId).select('name sharedStorageQuota workspaceAdmin');
  if (!team) return 'Team not found';
  const used = await teamUsedBytes(teamId);
  const limit = team.sharedStorageQuota * BYTES_PER_MB;
  if (used + bytes > limit) {
    return `The shared storage of "${team.name}" is full (${(used / BYTES_PER_MB).toFixed(1)} of ${team.sharedStorageQuota} MB used).`;
  }
  const level = crossedLevel(used, used + bytes, limit);
  if (level) {
    await notify(
      team.workspaceAdmin,
      'quota_warning',
      `The team "${team.name}" has used ${level}% of its shared storage.`,
      '/teams'
    );
  }
  return null;
};

module.exports = {
  currentMonth,
  crossedLevel,
  monthlyLimitOf,
  monthlyUsageOf,
  reserveAnalyses,
  releaseAnalyses,
  teamUsedBytes,
  teamStorageProblem,
};
