const mongoose = require('mongoose');

// H4 / F34 — pipeline configuration chosen by an admin.
// There is only one document, identified by key: 'global'.
// A null value means "use the built-in default" (the AI_MODEL env variable
// for the model, and each stage's own temperature: 0.2, or 0.3 for correction),
// so an untouched config behaves exactly like the pipeline did before.
const modelConfigSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      default: 'global',
      unique: true,
      immutable: true,
    },
    aiModel: {
      type: String,
      default: null,
      trim: true,
      maxlength: 200,
    },
    temperature: {
      type: Number,
      default: null,
      min: 0,
      max: 1,
    },
    // Minimum confidence (0–1) needed to accept a "supported" verdict without
    // sending the claim to the correction step. confidence = 1 - riskScore/100.
    confidenceThreshold: {
      type: Number,
      default: null,
      min: 0,
      max: 1,
    },
    claimExtractionEnabled: { type: Boolean, default: true },
    hallucinationDetectionEnabled: { type: Boolean, default: true },
    consistencyCheckEnabled: { type: Boolean, default: true },
    correctionEnabled: { type: Boolean, default: true },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// Returns the config as a plain object, creating the default document if needed.
modelConfigSchema.statics.getConfig = async function () {
  const doc = await this.findOneAndUpdate(
    { key: 'global' },
    { $setOnInsert: { key: 'global' } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  ).lean();
  return doc;
};

module.exports = mongoose.model('ModelConfig', modelConfigSchema);
