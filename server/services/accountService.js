// F33 — removes a user together with everything that belongs to them.
const Analysis = require('../models/Analysis');
const ApiKey = require('../models/ApiKey');
const Batch = require('../models/Batch');
const BugReport = require('../models/BugReport');
const Notification = require('../models/Notification');
const Session = require('../models/Session');
const Share = require('../models/Share');
const Team = require('../models/Team');
const User = require('../models/User');
const { deleteAnalysisCompletely } = require('./analysisCleanupService');
const { disconnectUserSockets } = require('../utils/realtime');

const endSessions = async (userId) => {
  await Session.updateMany({ user: userId, revoked: false }, { $set: { revoked: true } });
  await disconnectUserSockets(userId);
};

/** Teams the user led go to another member (an admin first), or are removed when empty. */
const leaveAllTeams = async (userId) => {
  const teams = await Team.find({ 'members.user': userId });
  for (const team of teams) {
    team.members = team.members.filter((m) => String(m.user) !== String(userId));
    if (team.members.length === 0) {
      await Team.deleteOne({ _id: team._id });
      continue;
    }
    if (String(team.workspaceAdmin) === String(userId)) {
      const next = team.members.find((m) => m.permissionLevel === 'admin') || team.members[0];
      next.permissionLevel = 'admin';
      team.workspaceAdmin = next.user;
    }
    await team.save();
  }
};

/** @returns {Promise<{ user: object, analyses: number } | null>} null when there is no such user */
const deleteAccount = async (userId) => {
  const user = await User.findByIdAndDelete(userId);
  if (!user) return null;
  await endSessions(userId);

  const analyses = await Analysis.find({ user: userId }).select('_id').lean();
  for (const analysis of analyses) {
    await deleteAnalysisCompletely(analysis);
  }
  await leaveAllTeams(userId);
  await Promise.all([
    ApiKey.deleteMany({ user: userId }),
    Batch.deleteMany({ user: userId }),
    BugReport.deleteMany({ user: userId }),
    Notification.deleteMany({ recipient: userId }),
    Share.deleteMany({ $or: [{ sharedBy: userId }, { sharedWith: userId }] }),
    Session.deleteMany({ user: userId }),
  ]);
  return { user, analyses: analyses.length };
};

module.exports = { deleteAccount, endSessions };
