const speakeasy = require('speakeasy');
const User = require('../models/User');
const { sendEmail } = require('./mailer');
const { sha256, sameHash, createOtp, hashRecoveryCode, OTP_MINUTES, OTP_MAX_ATTEMPTS } = require('./secrets');

const PRIVILEGED_ROLES = ['clinician', 'admin'];

// F16 — with REQUIRE_2FA=true clinicians and admins must set up 2FA before they
// can use anything else.
const isTwoFactorRequired = (user) =>
  process.env.REQUIRE_2FA === 'true' && PRIVILEGED_ROLES.includes(user?.role);
const needsTwoFactorSetup = (user) => isTwoFactorRequired(user) && !user.twoFactorEnabled;

const verifyTotp = (secret, code) =>
  !!secret &&
  !!code &&
  speakeasy.totp.verify({ secret, encoding: 'base32', token: String(code).trim(), window: 1 });

/** Emails a new 6-digit code. Returns false when it could not be sent. */
const sendEmailCode = async (user) => {
  const { code, record } = createOtp();
  await User.updateOne({ _id: user._id }, { $set: { emailOtp: record } });
  return sendEmail({
    to: user.email,
    subject: `${code} is your sign-in code`,
    message: `Your code is ${code}. It works for ${OTP_MINUTES} minutes.\n\nIf you did not ask for it, someone may know your password. Change it.`,
  });
};

/** Checks a code sent by email. Each try is counted first, so tries cannot be raced. */
const checkEmailCode = async (userId, code) => {
  const user = await User.findOneAndUpdate(
    {
      _id: userId,
      'emailOtp.expiresAt': { $gt: new Date() },
      'emailOtp.attempts': { $lt: OTP_MAX_ATTEMPTS },
    },
    { $inc: { 'emailOtp.attempts': 1 } },
    { returnDocument: 'after' }
  ).select('+emailOtp');
  if (!user || !sameHash(user.emailOtp.hash, sha256(String(code || '').trim()))) return false;
  await User.updateOne({ _id: userId }, { $set: { emailOtp: null } });
  return true;
};

/** Uses up a recovery code. Returns how many are left, or null if it is wrong. */
const useRecoveryCode = async (userId, code) => {
  const hash = hashRecoveryCode(code);
  const user = await User.findOneAndUpdate(
    { _id: userId, recoveryCodes: hash },
    { $pull: { recoveryCodes: hash } },
    { returnDocument: 'after' }
  ).select('+recoveryCodes');
  return user ? user.recoveryCodes.length : null;
};

module.exports = {
  isTwoFactorRequired,
  needsTwoFactorSetup,
  verifyTotp,
  sendEmailCode,
  checkEmailCode,
  useRecoveryCode,
};
