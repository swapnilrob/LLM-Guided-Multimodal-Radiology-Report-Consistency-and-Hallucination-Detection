const mongoose = require('mongoose');

// F19 — system-wide settings chosen by an admin. One document, key: 'global'.
// retentionDays: analyses (and their X-ray images) older than this are deleted
// automatically. null = no system-wide limit (users may still set their own).
const RETENTION_OPTIONS = [7, 30, 90, 180, 365];

const systemSettingsSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      default: 'global',
      unique: true,
      immutable: true,
    },
    retentionDays: {
      type: Number,
      enum: [...RETENTION_OPTIONS, null],
      default: null,
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  { timestamps: true }
);

systemSettingsSchema.statics.getSettings = async function () {
  return this.findOneAndUpdate(
    { key: 'global' },
    { $setOnInsert: { key: 'global' } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  ).lean();
};

const SystemSettings = mongoose.model('SystemSettings', systemSettingsSchema);
SystemSettings.RETENTION_OPTIONS = RETENTION_OPTIONS;

module.exports = SystemSettings;
