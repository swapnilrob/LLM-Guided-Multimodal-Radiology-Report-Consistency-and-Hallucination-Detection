const mongoose = require('mongoose');

const sessionSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    device: {
      type: String,
      default: 'Unknown device',
    },
    ipAddress: {
      type: String,
      required: true,
    },
    location: {
      type: String,
      default: 'Unknown location',
    },
    country: {
      type: String, // ISO code, null for local or unknown addresses
      default: null,
    },
    // F13 — id of the only refresh token that is valid now. It changes on every
    // refresh; the one before stays valid for a moment (see authController).
    refreshId: {
      type: String,
      default: null,
      select: false,
    },
    previousRefreshId: {
      type: String,
      default: null,
      select: false,
    },
    refreshRotatedAt: {
      type: Date,
      default: null,
      select: false,
    },
    lastActive: {
      type: Date,
      default: Date.now,
    },
    revoked: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: true,
  }
);

sessionSchema.index({ user: 1 });

module.exports = mongoose.model('Session', sessionSchema);