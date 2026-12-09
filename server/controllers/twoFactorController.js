const speakeasy = require('speakeasy');
const qrcode = require('qrcode');
const User = require('../models/User');
const { logAction } = require('../utils/auditLogger');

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

    const isValid = speakeasy.totp.verify({
      secret: user.twoFactorSecret,
      encoding: 'base32',
      token: String(token).trim(),
      window: 1,
    });

    if (!isValid) {
      return res.status(400).json({ success: false, message: 'Invalid verification code' });
    }

    user.twoFactorEnabled = true;
    await user.save();

    await logAction({
      actionType: '2fa_enabled',
      user: user._id,
      ipAddress: req.ip,
    });

    res.status(200).json({ success: true, message: 'Two-factor authentication enabled' });
  } catch (error) {
    next(error);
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

    user.twoFactorEnabled = false;
    user.twoFactorSecret = null;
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

module.exports = { setup2FA, verify2FASetup, disable2FA };
