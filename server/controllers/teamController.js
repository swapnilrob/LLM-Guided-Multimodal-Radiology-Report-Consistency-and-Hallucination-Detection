const crypto = require('crypto');
const mongoose = require('mongoose');
const Team = require('../models/Team');
const Analysis = require('../models/Analysis');
const { listBatches } = require('./batchController');
const { teamUsedBytes } = require('../services/quotaService');
const { logAction } = require('../utils/auditLogger');
const { getImageUrl, IMAGE_FIELDS } = require('../utils/imageAccess');

const invalidTeamId = (req, res) => {
  if (!mongoose.isValidObjectId(req.params.teamId)) {
    res.status(404).json({ success: false, message: 'Team not found' });
    return true;
  }
  return false;
};

// POST /api/teams — create a new team
const createTeam = async (req, res, next) => {
  try {
    const { name } = (req.body || {});

    if (!name || name.trim().length === 0) {
      return res.status(400).json({ success: false, message: 'Team name is required' });
    }

    const inviteCode = crypto.randomBytes(6).toString('hex');

    const team = await Team.create({
      name: name.trim(),
      workspaceAdmin: req.user._id,
      members: [{ user: req.user._id, permissionLevel: 'admin' }],
      inviteCode,
    });

    res.status(201).json({ success: true, team });
  } catch (error) {
    if (error.code === 11000 && error.keyPattern?.inviteCode) {
      // Extremely rare collision — retry once
      const inviteCode = crypto.randomBytes(6).toString('hex');
      try {
        const team = await Team.create({
          name: req.body.name.trim(),
          workspaceAdmin: req.user._id,
          members: [{ user: req.user._id, permissionLevel: 'admin' }],
          inviteCode,
        });
        return res.status(201).json({ success: true, team });
      } catch (retryError) {
        return next(retryError);
      }
    }
    next(error);
  }
};

// POST /api/teams/join — join a team via invite code
const joinTeam = async (req, res, next) => {
  try {
    const { inviteCode } = (req.body || {});

    if (!inviteCode) {
      return res.status(400).json({ success: false, message: 'Invite code is required' });
    }

    const team = await Team.findOne({ inviteCode: String(inviteCode).trim() });
    if (!team) {
      return res.status(404).json({ success: false, message: 'Invalid invite code' });
    }

    // Check if already a member
    const alreadyMember = team.members.some(
      (m) => m.user.toString() === req.user._id.toString()
    );
    if (alreadyMember) {
      return res.status(400).json({ success: false, message: 'You are already a member of this team' });
    }

    team.members.push({ user: req.user._id, permissionLevel: 'member' });
    await team.save();

    res.status(200).json({ success: true, message: 'Joined team successfully', team });
  } catch (error) {
    next(error);
  }
};

// GET /api/teams — list teams the current user belongs to
const getMyTeams = async (req, res, next) => {
  try {
    const teams = await Team.find({ 'members.user': req.user._id })
      .populate('members.user', 'fullName email role')
      .populate('workspaceAdmin', 'fullName email')
      .sort({ createdAt: -1 });

    res.status(200).json({ success: true, teams });
  } catch (error) {
    next(error);
  }
};

// GET /api/teams/:teamId — get single team details
const getTeamById = async (req, res, next) => {
  try {
    if (invalidTeamId(req, res)) return;
    const team = await Team.findById(req.params.teamId)
      .populate('members.user', 'fullName email role')
      .populate('workspaceAdmin', 'fullName email');

    if (!team) {
      return res.status(404).json({ success: false, message: 'Team not found' });
    }

    const isMember = team.members.some(
      (m) => m.user && m.user._id.toString() === req.user._id.toString()
    );
    if (!isMember) {
      return res.status(403).json({ success: false, message: 'You are not a member of this team' });
    }

    res.status(200).json({ success: true, team });
  } catch (error) {
    next(error);
  }
};

// GET /api/teams/:teamId/analyses — analyses that were added to this team (H7)
// Only analyses whose owner chose this team are listed; personal analyses of
// members stay private.
const getTeamAnalyses = async (req, res, next) => {
  try {
    if (invalidTeamId(req, res)) return;
    const team = await Team.findById(req.params.teamId);
    if (!team) {
      return res.status(404).json({ success: false, message: 'Team not found' });
    }

    const isMember = team.members.some(
      (m) => m.user.toString() === req.user._id.toString()
    );
    if (!isMember) {
      return res.status(403).json({ success: false, message: 'You are not a member of this team' });
    }

    const analyses = await Analysis.find({ team: team._id })
      .populate('user', 'fullName email')
      .select(`user ${IMAGE_FIELDS} reliabilityScore status createdAt claims`)
      .sort({ createdAt: -1 })
      .limit(100);

    // Add claim count without sending full claim data
    const result = analyses.map((a) => ({
      _id: a._id,
      user: a.user,
      imageUrl: getImageUrl(a),
      reliabilityScore: a.reliabilityScore,
      status: a.status,
      createdAt: a.createdAt,
      claimCount: a.claims ? a.claims.length : 0,
    }));

    res.status(200).json({ success: true, analyses: result });
  } catch (error) {
    next(error);
  }
};

const isMemberOf = (team, userId) => team.members.some((m) => String(m.user) === String(userId));

// GET /api/teams/:teamId/workspace — F42: shared storage and the team's batch queue
const getTeamWorkspace = async (req, res, next) => {
  try {
    if (invalidTeamId(req, res)) return;
    const team = await Team.findById(req.params.teamId);
    if (!team || !isMemberOf(team, req.user._id)) {
      return res.status(404).json({ success: false, message: 'Team not found' });
    }
    const [usedBytes, batches] = await Promise.all([teamUsedBytes(team._id), listBatches({ team: team._id })]);
    res.status(200).json({
      success: true,
      storage: { usedMB: Math.round((usedBytes / 1024 / 1024) * 10) / 10, limitMB: team.sharedStorageQuota },
      batches,
    });
  } catch (error) {
    next(error);
  }
};

// PATCH /api/teams/:teamId/members/:userId   Body: { permissionLevel: 'member' | 'admin' }
const updateMember = async (req, res, next) => {
  try {
    if (invalidTeamId(req, res)) return;
    const { permissionLevel } = req.body || {};
    if (!['member', 'admin'].includes(permissionLevel)) {
      return res.status(400).json({ success: false, message: "permissionLevel must be 'member' or 'admin'" });
    }
    const team = await Team.findById(req.params.teamId);
    const me = team?.members.find((m) => String(m.user) === String(req.user._id));
    if (!me) return res.status(404).json({ success: false, message: 'Team not found' });
    if (me.permissionLevel !== 'admin') {
      return res.status(403).json({ success: false, message: 'Only team admins can change permissions' });
    }
    const member = team.members.find((m) => String(m.user) === req.params.userId);
    if (!member) return res.status(404).json({ success: false, message: 'Member not found' });
    if (String(member.user) === String(team.workspaceAdmin)) {
      return res.status(400).json({ success: false, message: 'The workspace owner is always an admin' });
    }
    member.permissionLevel = permissionLevel;
    await team.save();
    await logAction({
      actionType: 'team_permission_changed',
      user: req.user._id,
      ipAddress: req.ip,
      details: { teamId: team._id, member: req.params.userId, permissionLevel },
    });
    res.status(200).json({ success: true, message: 'Permission changed' });
  } catch (error) {
    next(error);
  }
};

// DELETE /api/teams/:teamId/members/:userId — remove a member (admin only)
const removeMember = async (req, res, next) => {
  try {
    if (invalidTeamId(req, res)) return;
    const team = await Team.findById(req.params.teamId);
    if (!team) {
      return res.status(404).json({ success: false, message: 'Team not found' });
    }

    // Check that the requester is team admin
    const requesterMembership = team.members.find(
      (m) => m.user.toString() === req.user._id.toString()
    );
    if (!requesterMembership || requesterMembership.permissionLevel !== 'admin') {
      return res.status(403).json({ success: false, message: 'Only team admins can remove members' });
    }

    // Cannot remove the workspace admin
    if (req.params.userId === team.workspaceAdmin.toString()) {
      return res.status(400).json({ success: false, message: 'Cannot remove the workspace admin' });
    }

    team.members = team.members.filter(
      (m) => m.user.toString() !== req.params.userId
    );
    await team.save();

    // The removed member's analyses are no longer shared with this team
    if (mongoose.isValidObjectId(req.params.userId)) {
      await Analysis.updateMany(
        { team: team._id, user: req.params.userId },
        { $set: { team: null } }
      );
    }

    res.status(200).json({ success: true, message: 'Member removed' });
  } catch (error) {
    next(error);
  }
};

// PATCH /api/teams/:teamId/leave — current user leaves the team
const leaveTeam = async (req, res, next) => {
  try {
    if (invalidTeamId(req, res)) return;
    const team = await Team.findById(req.params.teamId);
    if (!team) {
      return res.status(404).json({ success: false, message: 'Team not found' });
    }

    if (team.workspaceAdmin.toString() === req.user._id.toString()) {
      return res.status(400).json({ success: false, message: 'Workspace admin cannot leave. Transfer admin first or delete the team.' });
    }

    team.members = team.members.filter(
      (m) => m.user.toString() !== req.user._id.toString()
    );
    await team.save();

    // Your analyses are no longer shared with a team you left
    await Analysis.updateMany(
      { team: team._id, user: req.user._id },
      { $set: { team: null } }
    );

    res.status(200).json({ success: true, message: 'Left the team' });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  createTeam,
  joinTeam,
  getMyTeams,
  getTeamById,
  getTeamAnalyses,
  getTeamWorkspace,
  updateMember,
  removeMember,
  leaveTeam,
};