const speakeasy = require('speakeasy');
const qrcode = require('qrcode');
const User = require('../models/User');
const { isEmailConfigured } = require('../utils/mailer');
const { createRecoveryCodes } = require('../utils/secrets');
const { isTwoFactorRequired, verifyTotp, sendEmailCode, checkEmailCode } = require('../utils/twoFactor');
const { logAction } = require('../utils/auditLogger');

// Switches 2FA on and creates the recovery codes, which are shown only once
const enable2FA = async (user, method, req) => {
  const { codes, hashes } = createRecoveryCodes();
  user.twoFactorEnabled = true;
  user.twoFactorMethod = method;
  user.recoveryCodes = hashes;
  await user.save();
  await logAction({ actionType: '2fa_enabled', user: user._id, ipAddress: req.ip, details: { method } });
  return { success: true, message: 'Two-factor authentication enabled', recoveryCodes: codes };
};

// --- Step 1: Generate a secret and QR code for the user to scan ---
const setup2FA = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    // Do not silently replace the secret of an authenticator that is in use
    if (user.twoFactorEnabled) {
      return res.status(400).json({
        success: false,
        message: 'Two-factor authentication is already enabled. Disable it first to set it up again.',
      });
    }

    const secret = speakeasy.generateSecret({
      name: `RadiologyDetector (${user.email})`,
    });

    // Stored as a pending secret; 2FA is only switched on after verification
    user.twoFactorSecret = secret.base32;
    await user.save();

    const qrCodeDataUrl = await qrcode.toDataURL(secret.otpauth_url);

    res.status(200).json({
      success: true,
      qrCode: qrCodeDataUrl,
      secret: secret.base32, // manual-entry fallback, shown once during setup
    });
  } catch (error) {
    next(error);
  }
};

// --- Step 2: Verify the first code to actually enable 2FA ---
const verify2FASetup = async (req, res, next) => {
  try {
    const { token } = req.body || {};
    if (!token) {
      return res.status(400).json({ success: false, message: 'Verification code is required' });
    }

    // twoFactorSecret is hidden by default (select: false)
    const user = await User.findById(req.user._id).select('+twoFactorSecret');
    if (!user || !user.twoFactorSecret) {
      return res.status(400).json({ success: false, message: 'No 2FA setup in progress' });
    }
    if (user.twoFactorEnabled) {
      return res.status(400).json({ success: false, message: 'Two-factor authentication is already enabled' });
    }

    if (!verifyTotp(user.twoFactorSecret, token)) {
      return res.status(400).json({ success: false, message: 'Invalid verification code' });
    }

    return res.status(200).json(await enable2FA(user, 'totp', req));
  } catch (error) {
    next(error);
  }
};

// --- Email codes instead of an app (F16) ---
const setupEmail2FA = async (req, res, next) => {
  try {
    if (req.user.twoFactorEnabled) {
      return res.status(400).json({
        success: false,
        message: 'Two-factor authentication is already enabled. Disable it first to change the method.',
      });
    }
    if (!isEmailConfigured() || !(await sendEmailCode(req.user))) {
      return res.status(503).json({
        success: false,
        message: 'Email codes are not available right now. Use an authenticator app instead.',
      });
    }
    return res.status(200).json({ success: true, message: `We sent a code to ${req.user.email}` });
  } catch (error) {
    return next(error);
  }
};

const verifyEmail2FASetup = async (req, res, next) => {
  try {
    if (req.user.twoFactorEnabled) {
      return res.status(400).json({ success: false, message: 'Two-factor authentication is already enabled' });
    }
    if (!(await checkEmailCode(req.user._id, (req.body || {}).token))) {
      return res.status(400).json({ success: false, message: 'That code is wrong or has expired' });
    }
    const user = await User.findById(req.user._id);
    return res.status(200).json(await enable2FA(user, 'email', req));
  } catch (error) {
    return next(error);
  }
};

// --- New recovery codes; the old ones stop working ---
// Body: { password }
const regenerateRecoveryCodes = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id).select('+password');
    if (!user.twoFactorEnabled) {
      return res.status(400).json({ success: false, message: 'Two-factor authentication is not enabled' });
    }
    if (!(await user.comparePassword(String((req.body || {}).password || '')))) {
      return res.status(401).json({ success: false, code: 'WRONG_PASSWORD', message: 'Password is incorrect' });
    }
    const { codes, hashes } = createRecoveryCodes();
    await User.updateOne({ _id: user._id }, { $set: { recoveryCodes: hashes } });
    await logAction({ actionType: 'recovery_codes_created', user: user._id, ipAddress: req.ip });
    return res.status(200).json({ success: true, recoveryCodes: codes });
  } catch (error) {
    return next(error);
  }
};

// --- Disable 2FA ---
// Body: { password } — the current password is required, so a stolen
// access token alone cannot switch 2FA off.
const disable2FA = async (req, res, next) => {
  try {
    const { password } = req.body || {};
    if (!password) {
      return res.status(400).json({ success: false, message: 'Your current password is required' });
    }

    const user = await User.findById(req.user._id).select('+password');
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    if (!(await user.comparePassword(String(password)))) {
      return res.status(401).json({
        success: false,
        code: 'WRONG_PASSWORD',
        message: 'Password is incorrect',
      });
    }

    if (isTwoFactorRequired(user)) {
      return res.status(403).json({
        success: false,
        message: 'Your role requires two-factor authentication, so it cannot be turned off.',
      });
    }

    user.twoFactorEnabled = false;
    user.twoFactorSecret = null;
    user.recoveryCodes = [];
    await user.save();

    await logAction({
      actionType: '2fa_disabled',
      user: user._id,
      ipAddress: req.ip,
    });

    res.status(200).json({ success: true, message: 'Two-factor authentication disabled' });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  setup2FA,
  verify2FASetup,
  setupEmail2FA,
  verifyEmail2FASetup,
  regenerateRecoveryCodes,
  disable2FA,
};
