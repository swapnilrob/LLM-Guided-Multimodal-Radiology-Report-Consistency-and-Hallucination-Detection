const mongoose = require('mongoose');

const claimSchema = new mongoose.Schema(
  {
    text: {
      type: String,
      required: true,
    },
    anatomicalRegion: {
      type: String,
      default: null,
    },
    verdict: {
      type: String,
      enum: ['supported', 'uncertain', 'hallucinated'],
      default: 'uncertain',
    },
    riskScore: {
      type: Number,
      min: 0,
      max: 100,
      default: null,
    },
    confidenceInterval: {
      type: Number,
      default: null,
    },
    explanation: {
      type: String,
      default: null,
    },
    boundingBox: {
      x: { type: Number, default: null },
      y: { type: Number, default: null },
      width: { type: Number, default: null },
      height: { type: Number, default: null },
    },
  },
  { _id: true }
);

const consistencyViolationSchema = new mongoose.Schema(
  {
    findingsSentence: {
      type: String,
      required: true,
    },
    impressionSentence: {
      type: String,
      required: true,
    },
    explanation: {
      type: String,
      default: null,
    },
  },
  { _id: true }
);

// H1 / F10 — the clinician's final decision on the AI correction.
// finalReportText is stored encrypted, like originalReportText.
const clinicianDecisionSchema = new mongoose.Schema(
  {
    action: {
      type: String,
      enum: ['accepted', 'overruled', 'marked_valid'],
      required: true,
    },
    finalReportText: {
      type: String,
      required: true,
    },
    note: {
      type: String,
      default: null,
      maxlength: 2000,
    },
    decidedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    decidedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { _id: false }
);

const analysisSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    // H7 — optional team workspace this analysis is shared with
    team: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Team',
      default: null,
    },
    imageUrl: {
      type: String,
      required: true,
    },
    // Cloudinary public_id, so the image can be removed when the analysis is deleted
    cloudinaryPublicId: {
      type: String,
      default: null,
    },
    // H3 — size of the uploaded image in bytes (counted against the user's quota)
    imageBytes: {
      type: Number,
      default: 0,
      min: 0,
    },
    originalReportText: {
      type: String,
      required: true,
    },
    claims: [claimSchema],
    consistencyViolations: [consistencyViolationSchema],
    reliabilityScore: {
      type: Number,
      min: 0,
      max: 100,
      default: null,
    },
    correctedReportText: {
      type: String,
      default: null,
    },
    clinicianDecision: {
      type: clinicianDecisionSchema,
      default: null,
    },
    status: {
      type: String,
      enum: [
        'processing',
        'extracting_claims',
        'detecting_hallucinations',
        'checking_consistency',
        'generating_correction',
        'complete',
        'failed',
      ],
      default: 'processing',
    },
    errorMessage: {
      type: String,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

analysisSchema.index({ user: 1, createdAt: -1 });
analysisSchema.index({ team: 1, createdAt: -1 });

module.exports = mongoose.model('Analysis', analysisSchema);