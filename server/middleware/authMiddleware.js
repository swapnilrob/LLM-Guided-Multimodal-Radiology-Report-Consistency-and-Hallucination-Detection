const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Session = require('../models/Session');
const { needsTwoFactorSetup } = require('../utils/twoFactor');

// How often a session's lastActive time is written (avoids a DB write per request)
const LAST_ACTIVE_UPDATE_MS = 60 * 1000;

class AuthError extends Error {
  constructor(message, statusCode = 401, code = 'NOT_AUTHORIZED') {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

/**
 * Checks an access token and returns { user, session }.
 * Throws AuthError when the token is invalid or expired, was issued for a
 * special purpose (2FA), has no session, belongs to a revoked session, or
 * belongs to an account that is not active (C6).
 * Used by protect, optionalAuth and the Socket.io handshake.
 */
const authenticateAccessToken = async (token) => {
  let decoded;
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    throw new AuthError('Not authorized, token invalid or expired');
  }

  // Temporary 2FA tokens and old tokens without a session are not accepted
  if (decoded.purpose || !decoded.id || !decoded.sid) {
    throw new AuthError('Not authorized, token invalid or expired');
  }

  let session;
  try {
    session = await Session.findOne({ _id: decoded.sid, user: decoded.id, revoked: false });
  } catch {
    session = null; // malformed id
  }
  if (!session) {
    throw new AuthError('Your session has ended. Please sign in again.', 401, 'SESSION_REVOKED');
  }

  const user = await User.findById(decoded.id);
  if (!user) {
    throw new AuthError('Not authorized, user no longer exists');
  }
  if (user.accountStatus !== 'active') {
    throw new AuthError('This account is not active', 403, 'ACCOUNT_INACTIVE');
  }

  if (!session.lastActive || Date.now() - session.lastActive.getTime() > LAST_ACTIVE_UPDATE_MS) {
    await Session.updateOne({ _id: session._id }, { $set: { lastActive: new Date() } });
  }

  return { user, session };
};

const getBearerToken = (req) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  return authHeader.slice(7).trim() || null;
};

// Requires a valid access token.
const protect = async (req, res, next) => {
  const token = getBearerToken(req);
  if (!token) {
    return res.status(401).json({
      success: false,
      message: 'Not authorized, no token provided',
    });
  }

  try {
    const { user, session } = await authenticateAccessToken(token);
    req.user = user;
    req.sessionId = session._id;
    // F16 — nothing but the account pages until a required 2FA is set up
    if (needsTwoFactorSetup(user) && !/^\/api\/(auth|sessions)(\/|$)/.test(req.originalUrl.split('?')[0])) {
      return res.status(403).json({
        success: false,
        code: 'TWO_FACTOR_SETUP_REQUIRED',
        message: 'Your role requires two-factor authentication. Set it up to continue.',
      });
    }
    return next();
  } catch (error) {
    if (error instanceof AuthError) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message,
      });
    }
    return next(error);
  }
};

// Like protect, but a request without a token continues as anonymous
// (req.user stays undefined). A token that is present but invalid still gets
// a 401, so the client can refresh it and retry. Used for share links (C4).
const optionalAuth = async (req, res, next) => {
  const token = getBearerToken(req);
  if (!token) return next();
  return protect(req, res, next);
};

const restrictTo = (...allowedRoles) => {
  return (req, res, next) => {
    if (!req.user || !allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to perform this action',
      });
    }
    next();
  };
};

module.exports = { protect, optionalAuth, restrictTo, authenticateAccessToken, AuthError };
