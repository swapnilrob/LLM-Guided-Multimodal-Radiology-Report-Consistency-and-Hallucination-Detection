const mongoose = require('mongoose');

const SECRET_FIELDS = ['password', 'twoFactorSecret', 'recoveryCodes', 'emailOtp', 'passwordReset'];

const userSchema = new mongoose.Schema(
  {
    fullName: {
      type: String,
      required: true,
      trim: true,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    password: {
      type: String,
      required: true,
      select: false, // never returned unless a query asks for '+password'
    },
    role: {
      type: String,
      enum: ['general_user', 'clinician', 'admin'],
      default: 'general_user',
    },
    twoFactorEnabled: {
      type: Boolean,
      default: false,
    },
    twoFactorSecret: {
      type: String,
      default: null,
      select: false, // never returned unless a query asks for '+twoFactorSecret'
    },
    // F16 — 'totp' (authenticator app) or 'email' (code sent by email)
    twoFactorMethod: {
      type: String,
      enum: ['totp', 'email'],
      default: 'totp',
    },
    // SHA-256 hashes of unused one-time recovery codes
    recoveryCodes: {
      type: [String],
      default: [],
      select: false,
    },
    // Code sent by email: { hash, expiresAt, attempts }
    emailOtp: {
      type: new mongoose.Schema(
        { hash: String, expiresAt: Date, attempts: { type: Number, default: 0 } },
        { _id: false }
      ),
      default: null,
      select: false,
    },
    // F33 — password reset started by an admin: { hash, expiresAt }
    passwordReset: {
      type: new mongoose.Schema({ hash: String, expiresAt: Date }, { _id: false }),
      default: null,
      select: false,
    },
    // F28 — { [event]: { inApp, email } }; missing events use the defaults
    notificationPrefs: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    // F24 — display settings, so they follow the user to other devices
    displayPrefs: {
      theme: { type: String, enum: ['light', 'dark'], default: 'light' },
      fontSize: { type: String, enum: ['small', 'medium', 'large'], default: 'medium' },
      highContrast: { type: Boolean, default: false },
    },
    // F25 — the walkthrough is shown until it is finished or skipped
    onboardingCompleted: {
      type: Boolean,
      default: false,
    },
    // F36 — analyses allowed per calendar month (null = DEFAULT_MONTHLY_ANALYSES)
    monthlyAnalysisLimit: {
      type: Number,
      default: null,
      min: 1,
    },
    // Analyses started this month. A counter, so deleting does not give any back.
    analysisUsage: {
      month: { type: String, default: null }, // 'YYYY-MM'
      count: { type: Number, default: 0 },
    },
    // Bytes of X-ray images currently stored for this user
    storageQuotaUsed: {
      type: Number,
      default: 0,
      min: 0,
    },
    // Storage limit in MB (set by an admin in the Quota panel)
    storageQuotaLimit: {
      type: Number,
      default: 500,
      min: 1,
    },
    // F19 — the user's own auto-deletion schedule in days (null = keep until deleted)
    retentionDays: {
      type: Number,
      enum: [7, 30, 90, null],
      default: null,
    },
    accountStatus: {
      type: String,
      enum: ['active', 'suspended', 'deleted'],
      default: 'active',
    },
    lastLogin: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    // Extra safety net: even if a query selects them, secret fields are
    // removed whenever a user document is turned into JSON for a response.
    toJSON: {
      transform(doc, ret) {
        SECRET_FIELDS.forEach((field) => delete ret[field]);
        return ret;
      },
    },
    toObject: {
      transform(doc, ret) {
        SECRET_FIELDS.forEach((field) => delete ret[field]);
        return ret;
      },
    },
  }
);

const bcrypt = require('bcryptjs');

userSchema.pre('save', async function () {
  if (!this.isModified('password')) {
    return;
  }
  const salt = await bcrypt.genSalt(10);
  this.password = await bcrypt.hash(this.password, salt);
});

userSchema.methods.comparePassword = async function (candidatePassword) {
  return bcrypt.compare(candidatePassword, this.password);
};

module.exports = mongoose.model('User', userSchema);