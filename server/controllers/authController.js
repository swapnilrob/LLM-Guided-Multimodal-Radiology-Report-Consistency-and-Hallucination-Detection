const jwt = require('jsonwebtoken');
const speakeasy = require('speakeasy');
const User = require('../models/User');
const Session = require('../models/Session');
const { logAction } = require('../utils/auditLogger');
const { notify } = require('../utils/notify');
const { publicUser } = require('../utils/publicUser');
const { disconnectUserSockets } = require('../utils/realtime');
const {
  generateAccessToken,
  generateRefreshToken,
  generateTwoFactorTempToken,
  verifyTwoFactorTempToken,
  sendRefreshTokenCookie,
  clearRefreshTokenCookie,
} = require('../utils/tokens');

const MIN_PASSWORD_LENGTH = 8;

const verifyTwoFactorCode = (secret, code) => {
  if (!secret || !code) return false;
  return speakeasy.totp.verify({
    secret,
    encoding: 'base32',
    token: String(code).trim(),
    window: 1,
  });
};

const deviceOf = (req) => (req.headers['user-agent'] || 'Unknown device').slice(0, 300);

/**
 * Opens a new session for the user and returns tokens bound to it.
 * The refresh token is sent as an httpOnly cookie.
 */
const startSession = async (user, req, res) => {
  const session = await Session.create({
    user: user._id,
    ipAddress: req.ip || 'unknown',
    device: deviceOf(req),
    lastActive: new Date(),
  });
  const accessToken = generateAccessToken(user._id, session._id);
  sendRefreshTokenCookie(res, generateRefreshToken(user._id, session._id));
  return { session, accessToken };
};

// M8 — tell the user when an account is signed in from a device not seen before
const alertIfNewDevice = async (user, req, newSessionId) => {
  const device = deviceOf(req);
  const seenBefore = await Session.exists({
    user: user._id,
    device,
    _id: { $ne: newSessionId },
  });
  if (!seenBefore) {
    const previous = await Session.exists({ user: user._id, _id: { $ne: newSessionId } });
    if (previous) {
      await notify(
        user._id,
        'new_device',
        `New sign-in to your account from ${device.slice(0, 80)} (IP ${req.ip || 'unknown'}). If this was not you, change your password and sign out of all devices.`,
        '/settings'
      );
    }
  }
};

// --- Shared final step of every successful sign-in (login and verify-2fa) ---
const completeLogin = async (user, req, res, details = {}) => {
  user.lastLogin = new Date();
  await user.save();

  const { session, accessToken } = await startSession(user, req, res);

  await logAction({
    actionType: 'login',
    user: user._id,
    ipAddress: req.ip,
    details: { email: user.email, sessionId: session._id, ...details },
  });

  await alertIfNewDevice(user, req, session._id);

  return res.status(200).json({
    success: true,
    accessToken,
    user: publicUser(user),
  });
};

// --- Register ---
const register = async (req, res, next) => {
  try {
    const { fullName, email, password } = req.body || {};

    if (!fullName || !email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Full name, email, and password are all required',
      });
    }

    if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
      return res.status(400).json({
        success: false,
        message: `Password must be at least ${MIN_PASSWORD_LENGTH} characters`,
      });
    }

    const existingUser = await User.findOne({ email: String(email).toLowerCase() });
    if (existingUser) {
      return res.status(409).json({
        success: false,
        message: 'An account with this email already exists',
      });
    }

    const user = await User.create({ fullName, email, password });

    const { accessToken } = await startSession(user, req, res);

    await logAction({
      actionType: 'register',
      user: user._id,
      ipAddress: req.ip,
      details: { email: user.email },
    });

    res.status(201).json({
      success: true,
      accessToken,
      user: publicUser(user),
    });
  } catch (error) {
    next(error);
  }
};

// --- Login (step 1) ---
// Body: { email, password, twoFactorToken? }
const login = async (req, res, next) => {
  try {
    const { email, password, twoFactorToken } = req.body || {};

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Email and password are required',
      });
    }

    // password and twoFactorSecret are hidden by default (select: false)
    const user = await User.findOne({ email: String(email).toLowerCase() }).select(
      '+password +twoFactorSecret'
    );
    if (!user || !(await user.comparePassword(String(password)))) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password',
      });
    }

    if (user.accountStatus !== 'active') {
      return res.status(403).json({
        success: false,
        message: 'This account is not active',
      });
    }

    // --- 2FA (C1) ---
    if (user.twoFactorEnabled) {
      // No code yet — give the client a 5-minute temporary token so the
      // 2FA page can finish the sign-in through POST /auth/verify-2fa.
      if (!twoFactorToken) {
        return res.status(200).json({
          success: true,
          twoFactorRequired: true,
          tempToken: generateTwoFactorTempToken(user._id),
          message: 'Two-factor authentication code required',
        });
      }

      // Code sent together with the password (e.g. API clients)
      if (!verifyTwoFactorCode(user.twoFactorSecret, twoFactorToken)) {
        await logAction({
          actionType: 'login_2fa_failed',
          user: user._id,
          ipAddress: req.ip,
          details: { email: user.email },
        });
        return res.status(401).json({
          success: false,
          message: 'Invalid two-factor authentication code',
        });
      }

      return completeLogin(user, req, res, { twoFactor: true });
    }

    return completeLogin(user, req, res);
  } catch (error) {
    next(error);
  }
};

// --- Login (step 2, only when 2FA is on) ---
// Body: { tempToken, twoFactorToken }
const verifyTwoFactorLogin = async (req, res, next) => {
  try {
    const { tempToken, twoFactorToken } = req.body || {};

    if (!tempToken || !twoFactorToken) {
      return res.status(400).json({
        success: false,
        message: 'Temporary token and verification code are required',
      });
    }

    const expired = () =>
      res.status(401).json({
        success: false,
        code: 'TEMP_TOKEN_INVALID',
        message: 'Your sign-in attempt has expired. Please sign in again.',
      });

    const decoded = verifyTwoFactorTempToken(tempToken);
    if (!decoded) return expired();

    const user = await User.findById(decoded.id).select('+twoFactorSecret');
    if (!user || user.accountStatus !== 'active' || !user.twoFactorEnabled) {
      return expired();
    }

    if (!verifyTwoFactorCode(user.twoFactorSecret, twoFactorToken)) {
      await logAction({
        actionType: 'login_2fa_failed',
        user: user._id,
        ipAddress: req.ip,
        details: { email: user.email },
      });
      return res.status(401).json({
        success: false,
        message: 'Invalid two-factor authentication code',
      });
    }

    return completeLogin(user, req, res, { twoFactor: true });
  } catch (error) {
    next(error);
  }
};

// --- Change Password (C2) ---
// Body: { currentPassword, newPassword }
// Keeps the current session signed in and revokes every other session.
const changePassword = async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body || {};

    if (!currentPassword || !newPassword) {
      return res.status(400).json({
        success: false,
        message: 'Current password and new password are required',
      });
    }

    if (typeof newPassword !== 'string' || newPassword.length < MIN_PASSWORD_LENGTH) {
      return res.status(400).json({
        success: false,
        message: `New password must be at least ${MIN_PASSWORD_LENGTH} characters`,
      });
    }

    if (currentPassword === newPassword) {
      return res.status(400).json({
        success: false,
        message: 'New password must be different from the current password',
      });
    }

    const user = await User.findById(req.user._id).select('+password');
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    if (!(await user.comparePassword(String(currentPassword)))) {
      return res.status(401).json({
        success: false,
        code: 'WRONG_PASSWORD',
        message: 'Current password is incorrect',
      });
    }

    // The pre-save hook in User.js hashes the new password
    user.password = newPassword;
    await user.save();

    const otherSessions = await Session.find({
      user: user._id,
      revoked: false,
      _id: { $ne: req.sessionId },
    }).select('_id');
    const revoked = await Session.updateMany(
      { _id: { $in: otherSessions.map((s) => s._id) } },
      { $set: { revoked: true } }
    );
    for (const s of otherSessions) {
      await disconnectUserSockets(user._id, s._id);
    }

    await logAction({
      actionType: 'password_change',
      user: user._id,
      ipAddress: req.ip,
      details: { otherSessionsRevoked: revoked.modifiedCount || 0 },
    });

    return res.status(200).json({
      success: true,
      message: 'Password changed successfully. Other devices have been signed out.',
    });
  } catch (error) {
    next(error);
  }
};

// --- Refresh access token (H2, C6) ---
// Uses the httpOnly refresh cookie. Fails if the session was revoked or the
// account is no longer active.
const refreshToken = async (req, res, next) => {
  try {
    const token = req.cookies?.refreshToken;
    const fail = (status = 401, message = 'Invalid or expired refresh token') => {
      clearRefreshTokenCookie(res);
      return res.status(status).json({ success: false, message });
    };

    if (!token) {
      return res.status(401).json({ success: false, message: 'No refresh token provided' });
    }

    let decoded;
    try {
      decoded = jwt.verify(token, process.env.JWT_REFRESH_SECRET);
    } catch {
      return fail();
    }
    if (!decoded.id || !decoded.sid) return fail();

    let session = null;
    try {
      session = await Session.findOne({ _id: decoded.sid, user: decoded.id, revoked: false });
    } catch {
      session = null;
    }
    if (!session) return fail(401, 'Your session has ended. Please sign in again.');

    const user = await User.findById(decoded.id);
    if (!user) return fail();
    if (user.accountStatus !== 'active') {
      session.revoked = true;
      await session.save();
      return fail(403, 'This account is not active');
    }

    session.lastActive = new Date();
    await session.save();

    res.status(200).json({
      success: true,
      accessToken: generateAccessToken(user._id, session._id),
      user: publicUser(user),
    });
  } catch (error) {
    next(error);
  }
};

// --- Logout (current device) ---
// Revokes the session named in the refresh cookie and clears the cookie.
const logout = async (req, res, next) => {
  try {
    const token = req.cookies?.refreshToken;
    if (token) {
      try {
        const decoded = jwt.verify(token, process.env.JWT_REFRESH_SECRET, {
          ignoreExpiration: true,
        });
        if (decoded.sid) {
          await Session.updateOne(
            { _id: decoded.sid, user: decoded.id },
            { $set: { revoked: true } }
          );
          await disconnectUserSockets(decoded.id, decoded.sid);
          await logAction({
            actionType: 'logout',
            user: decoded.id,
            ipAddress: req.ip,
            details: { sessionId: decoded.sid },
          });
        }
      } catch {
        // invalid cookie — nothing to revoke
      }
    }
    clearRefreshTokenCookie(res);
    res.status(200).json({ success: true, message: 'Logged out successfully' });
  } catch (error) {
    next(error);
  }
};

// --- Get Current User ---
const getMe = async (req, res, next) => {
  try {
    res.status(200).json({
      success: true,
      user: publicUser(req.user),
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  register,
  login,
  verifyTwoFactorLogin,
  changePassword,
  refreshToken,
  logout,
  getMe,
};
