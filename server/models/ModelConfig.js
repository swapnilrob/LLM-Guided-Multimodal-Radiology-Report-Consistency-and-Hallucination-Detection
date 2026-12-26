const mongoose = require('mongoose');
const { decrypt } = require('../utils/encryption');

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

    // Stage 4 mode (Code Fix Guide Part 6):
    //   sections → Findings vs Impression only (the original behaviour)
    //   pairwise → every pair of extracted claims is compared
    //   both     → union of the two
    consistencyMode: {
      type: String,
      enum: ['sections', 'pairwise', 'both'],
      default: 'sections',
    },
    // Multi-pass voting for pairwise mode: prompt wordings to run (1–3) and
    // how many must agree for a pair to be flagged (1 = OR-logic, best recall)
    consistencyPasses: { type: Number, default: 1, min: 1, max: 3 },
    consistencyMinVotes: { type: Number, default: 1, min: 1, max: 3 },
    // Only compare claims whose anatomical regions overlap (fewer AI calls)
    pairwiseSameRegionOnly: { type: Boolean, default: false },

    // F09 — self-consistency sampling for calibrated confidence:
    //   off     → no confidence values
    //   flagged → resample only claims that are uncertain or low-confidence (risk 30–70)
    //   all     → resample every claim (k extra AI calls per analysis)
    confidenceSampling: {
      type: String,
      enum: ['off', 'flagged', 'all'],
      default: 'flagged',
    },
    confidenceSamples: { type: Number, default: 5, min: 3, max: 10 },
    // F04 — one extra AI call that checks where each finding is, separately from
    // whether it is there
    locationCheckEnabled: { type: Boolean, default: true },
    // F34 — OpenRouter key set in the admin panel, encrypted. Empty = the key in
    // ai-service/.env is used.
    providerKeyEncrypted: { type: String, default: null, select: false },
    providerKeyLast4: { type: String, default: null },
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

// The decrypted provider key, or null. Only the pipeline uses this.
modelConfigSchema.statics.getProviderKey = async function () {
  const doc = await this.findOne({ key: 'global' }).select('+providerKeyEncrypted').lean();
  return doc?.providerKeyEncrypted ? decrypt(doc.providerKeyEncrypted) : null;
};

module.exports = mongoose.model('ModelConfig', modelConfigSchema);
