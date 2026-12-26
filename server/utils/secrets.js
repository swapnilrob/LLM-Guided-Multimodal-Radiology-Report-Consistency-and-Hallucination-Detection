const crypto = require('crypto');

const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');

const sameHash = (a, b) =>
  !!a && !!b && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

// --- F16: recovery codes, e.g. K7QM-2XRT ---
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L
const randomBlock = () => Array.from({ length: 4 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');
const normalizeRecoveryCode = (code) => String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Ten one-time codes: `codes` to show once, `hashes` to store. */
const createRecoveryCodes = (count = 10) => {
  const codes = Array.from({ length: count }, () => `${randomBlock()}-${randomBlock()}`);
  return { codes, hashes: codes.map((c) => sha256(normalizeRecoveryCode(c))) };
};
const hashRecoveryCode = (code) => sha256(normalizeRecoveryCode(code));

// --- F16: 6-digit codes sent by email ---
const OTP_MINUTES = 10;
const OTP_MAX_ATTEMPTS = 5;
const createOtp = () => {
  const code = String(crypto.randomInt(1000000)).padStart(6, '0');
  return {
    code,
    record: { hash: sha256(code), expiresAt: new Date(Date.now() + OTP_MINUTES * 60 * 1000), attempts: 0 },
  };
};

const randomToken = () => crypto.randomBytes(32).toString('hex');

module.exports = {
  sha256,
  sameHash,
  createRecoveryCodes,
  hashRecoveryCode,
  createOtp,
  OTP_MINUTES,
  OTP_MAX_ATTEMPTS,
  randomToken,
};
