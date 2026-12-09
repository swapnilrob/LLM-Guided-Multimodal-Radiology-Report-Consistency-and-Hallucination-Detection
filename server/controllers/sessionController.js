const mongoose = require('mongoose');
const Session = require('../models/Session');
const { logAction } = require('../utils/auditLogger');
const { clearRefreshTokenCookie } = require('../utils/tokens');
const { disconnectUserSockets } = require('../utils/realtime');

// --- Get all active (non-revoked) sessions for the logged-in user ---
const getMySessions = async (req, res, next) => {
  try {
    const sessions = await Session.find({
      user: req.user._id,
      revoked: false,
    })
      .sort({ lastActive: -1 })
      .lean();

    const currentId = String(req.sessionId);
    res.status(200).json({
      success: true,
      count: sessions.length,
      sessions: sessions.map((s) => ({ ...s, current: String(s._id) === currentId })),
    });
  } catch (error) {
    next(error);
  }
};

// --- Revoke a specific session by its ID ---
const revokeSession = async (req, res, next) => {
  try {
    const { sessionId } = req.params;
    if (!mongoose.isValidObjectId(sessionId)) {
      return res.status(404).json({ success: false, message: 'Session not found' });
    }

    const session = await Session.findOne({
      _id: sessionId,
      user: req.user._id, // users can only revoke their OWN sessions
    });

    if (!session) {
      return res.status(404).json({
        success: false,
        message: 'Session not found',
      });
    }

    session.revoked = true;
    await session.save();

    const isCurrent = String(session._id) === String(req.sessionId);
    if (isCurrent) clearRefreshTokenCookie(res);
    await disconnectUserSockets(req.user._id, session._id);

    await logAction({
      actionType: 'session_revoked',
      user: req.user._id,
      ipAddress: req.ip,
      details: { sessionId },
    });

    res.status(200).json({
      success: true,
      current: isCurrent,
      message: 'Session revoked successfully',
    });
  } catch (error) {
    next(error);
  }
};

// --- H8: Sign out of all devices (including this one) ---
const revokeAllSessions = async (req, res, next) => {
  try {
    const result = await Session.updateMany(
      { user: req.user._id, revoked: false },
      { $set: { revoked: true } }
    );

    clearRefreshTokenCookie(res);
    await disconnectUserSockets(req.user._id);

    await logAction({
      actionType: 'sessions_revoked_all',
      user: req.user._id,
      ipAddress: req.ip,
      details: { count: result.modifiedCount || 0 },
    });

    res.status(200).json({
      success: true,
      revoked: result.modifiedCount || 0,
      message: 'Signed out of all devices',
    });
  } catch (error) {
    next(error);
  }
};

module.exports = { getMySessions, revokeSession, revokeAllSessions };
