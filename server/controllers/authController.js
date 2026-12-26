const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const User = require('../models/User');
const Session = require('../models/Session');
const { logAction } = require('../utils/auditLogger');
const { notify } = require('../utils/notify');
const { publicUser } = require('../utils/publicUser');
const { disconnectUserSockets } = require('../utils/realtime');
const { locateIp } = require('../utils/geo');
const { randomToken, sha256 } = require('../utils/secrets');
const { verifyTotp, sendEmailCode, checkEmailCode, useRecoveryCode } = require('../utils/twoFactor');
const {
  generateAccessToken,
  generateRefreshToken,
  generateTwoFactorTempToken,
  verifyTwoFactorTempToken,
  sendRefreshTokenCookie,
  clearRefreshTokenCookie,
} = require('../utils/tokens');

const MIN_PASSWORD_LENGTH = 8;

const deviceOf = (req) => (req.headers['user-agent'] || 'Unknown device').slice(0, 300);

/**
 * Opens a new session for the user and returns tokens bound to it.
 * The refresh token is sent as an httpOnly cookie.
 */
const startSession = async (user, req, res) => {
  const refreshId = randomToken();
  const location = locateIp(req.ip);
  const session = await Session.create({
    user: user._id,
    ipAddress: req.ip || 'unknown',
    location: location.label,
    country: location.country,
    refreshId,
    device: deviceOf(req),
    lastActive: new Date(),
  });
  const accessToken = generateAccessToken(user._id, session._id);
  sendRefreshTokenCookie(res, generateRefreshToken(user._id, session._id, refreshId));
  return { session, accessToken };
};

// M8 / F20 — tell the user when the account is used from a device or a country
// not seen before (in the app and by email)
const alertIfNewDevice = async (user, req, session) => {
  const others = { user: user._id, _id: { $ne: session._id } };
  if (!(await Session.exists(others))) return; // first sign-in ever
  const newDevice = !(await Session.exists({ ...others, device: session.device }));
  const newCountry =
    !!session.country &&
    !!(await Session.exists({ ...others, country: { $ne: null } })) &&
    !(await Session.exists({ ...others, country: session.country }));
  if (!newDevice && !newCountry) return;

  await notify(
    user._id,
    'new_device',
    `New sign-in to your account from a new ${newDevice && newCountry ? 'device and country' : newDevice ? 'device' : 'country'}: ${session.device.slice(0, 80)}, ${session.location} (IP ${session.ipAddress}). If this was not you, change your password and sign out of all devices.`,
    '/settings'
  );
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

  await alertIfNewDevice(user, req, session);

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

// F16 — second factor: a recovery code, a code sent by email, or an app code
const checkTwoFactor = async (user, { twoFactorToken, recoveryCode }) => {
  if (recoveryCode) return (await useRecoveryCode(user._id, recoveryCode)) !== null;
  if (user.twoFactorMethod === 'email') return checkEmailCode(user._id, twoFactorToken);
  return verifyTotp(user.twoFactorSecret, twoFactorToken);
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
      await logAction({
        actionType: 'login_failed',
        user: user?._id || null,
        ipAddress: req.ip,
        details: { email: String(email).slice(0, 200) },
      });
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
        const method = user.twoFactorMethod || 'totp';
        const emailSent = method === 'email' ? await sendEmailCode(user) : null;
        return res.status(200).json({
          success: true,
          twoFactorRequired: true,
          method,
          emailSent,
          tempToken: generateTwoFactorTempToken(user._id),
          message: 'Two-factor authentication code required',
        });
      }

      // Code sent together with the password (e.g. API clients)
      if (!(await checkTwoFactor(user, { twoFactorToken }))) {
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
// Body: { tempToken, twoFactorToken } or { tempToken, recoveryCode }
const verifyTwoFactorLogin = async (req, res, next) => {
  try {
    const { tempToken, twoFactorToken, recoveryCode } = req.body || {};

    if (!tempToken || (!twoFactorToken && !recoveryCode)) {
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

    if (!(await checkTwoFactor(user, { twoFactorToken, recoveryCode }))) {
      await logAction({
        actionType: 'login_2fa_failed',
        user: user._id,
        ipAddress: req.ip,
        details: { email: user.email },
      });
      return res.status(401).json({
        success: false,
        message: recoveryCode ? 'That recovery code is wrong or was already used' : 'Invalid two-factor authentication code',
      });
    }

    return completeLogin(user, req, res, { twoFactor: true, recoveryCode: !!recoveryCode });
  } catch (error) {
    next(error);
  }
};

// --- Send the email code again (F16) ---
// Body: { tempToken }
const resendTwoFactorEmail = async (req, res, next) => {
  try {
    const decoded = verifyTwoFactorTempToken((req.body || {}).tempToken || '');
    const user = decoded ? await User.findById(decoded.id) : null;
    if (!user || !user.twoFactorEnabled || user.twoFactorMethod !== 'email') {
      return res.status(401).json({
        success: false,
        code: 'TEMP_TOKEN_INVALID',
        message: 'Your sign-in attempt has expired. Please sign in again.',
      });
    }
    const sent = await sendEmailCode(user);
    return res.status(sent ? 200 : 503).json({
      success: sent,
      message: sent ? 'A new code is on its way' : 'The email could not be sent. Try again, or use a recovery code.',
    });
  } catch (error) {
    return next(error);
  }
};

// --- Set a new password with the link an admin created (F33) ---
// Body: { token, newPassword }
const resetPassword = async (req, res, next) => {
  try {
    const { token, newPassword } = req.body || {};
    if (typeof newPassword !== 'string' || newPassword.length < MIN_PASSWORD_LENGTH) {
      return res.status(400).json({
        success: false,
        message: `Password must be at least ${MIN_PASSWORD_LENGTH} characters`,
      });
    }
    // The link is used up in the same step that finds it, so it works only once
    const user = await User.findOneAndUpdate(
      {
        'passwordReset.hash': sha256(String(token || '')),
        'passwordReset.expiresAt': { $gt: new Date() },
        accountStatus: 'active',
      },
      { $set: { passwordReset: null } },
      { returnDocument: 'after' }
    );
    if (!user) {
      return res.status(400).json({
        success: false,
        message: 'This link has expired or was already used. Ask an admin for a new one.',
      });
    }
    user.password = newPassword;
    await user.save();
    await Session.updateMany({ user: user._id, revoked: false }, { $set: { revoked: true } });
    await disconnectUserSockets(user._id);
    await logAction({ actionType: 'password_reset', user: user._id, ipAddress: req.ip });
    return res.status(200).json({ success: true, message: 'Password saved. You can sign in now.' });
  } catch (error) {
    return next(error);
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

// F13 — each refresh token works once. The one before is still accepted for a
// minute, because two tabs can refresh at the same moment.
const ROTATION_GRACE_MS = 60 * 1000;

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

    if (!mongoose.isValidObjectId(decoded.sid)) return fail();
    const owned = { _id: decoded.sid, user: decoded.id, revoked: false };
    const usedId = decoded.rid || null; // null: token from before rotation existed
    const newId = randomToken();

    // Swap the token id in one step, so the same token cannot be swapped twice
    let currentId = newId;
    let session = await Session.findOneAndUpdate(
      { ...owned, refreshId: usedId },
      { $set: { refreshId: newId, previousRefreshId: usedId, refreshRotatedAt: new Date(), lastActive: new Date() } },
      { returnDocument: 'after' }
    );
    if (!session) {
      session = await Session.findOne(owned).select('+refreshId +previousRefreshId +refreshRotatedAt');
      if (!session) return fail(401, 'Your session has ended. Please sign in again.');
      const justRotated =
        usedId &&
        session.previousRefreshId === usedId &&
        Date.now() - session.refreshRotatedAt.getTime() < ROTATION_GRACE_MS;
      if (!justRotated) {
        // An old token came back: it may have been stolen, so end the session
        await Session.updateOne({ _id: session._id }, { $set: { revoked: true } });
        await disconnectUserSockets(decoded.id, session._id);
        await logAction({
          actionType: 'refresh_token_reuse',
          user: decoded.id,
          ipAddress: req.ip,
          details: { sessionId: session._id },
        });
        return fail(401, 'Your session has ended. Please sign in again.');
      }
      currentId = session.refreshId;
    }

    const user = await User.findById(decoded.id);
    if (!user) return fail();
    if (user.accountStatus !== 'active') {
      await Session.updateOne({ _id: session._id }, { $set: { revoked: true } });
      return fail(403, 'This account is not active');
    }

    sendRefreshTokenCookie(res, generateRefreshToken(user._id, session._id, currentId));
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
  resendTwoFactorEmail,
  resetPassword,
  changePassword,
  refreshToken,
  logout,
  getMe,
};
