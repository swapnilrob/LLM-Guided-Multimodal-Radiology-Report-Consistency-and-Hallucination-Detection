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
    // F09 — confidence = share of self-consistency samples that agreed with
    // the verdict (0–1); confidenceInterval = 95% Wilson interval of that share.
    // null when the claim was not resampled (see Model Config → confidenceSampling).
    confidence: {
      type: Number,
      min: 0,
      max: 1,
      default: null,
    },
    confidenceInterval: {
      type: new mongoose.Schema(
        {
          low: { type: Number, min: 0, max: 1 },
          high: { type: Number, min: 0, max: 1 },
        },
        { _id: false }
      ),
      default: null,
    },
    confidenceSamples: {
      type: Number,
      default: null,
    },
    // Code Fix Guide Part 3 — which stage flagged this claim
    flaggedBy: {
      type: String,
      enum: ['stage2', null],
      default: null,
    },
    explanation: {
      type: String,
      default: null,
    },
    // F04 — is the finding where the report says it is? Kept apart from the verdict.
    locationCheck: {
      type: new mongoose.Schema(
        {
          status: { type: String, enum: ['correct', 'incorrect', 'uncertain'], required: true },
          observedRegion: { type: String, default: null },
          explanation: { type: String, default: null },
        },
        { _id: false }
      ),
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
    // 'sections' → Findings vs Impression check; 'pairwise' → two claims compared.
    // For pairwise violations findingsSentence / impressionSentence hold
    // statement A / statement B.
    source: {
      type: String,
      enum: ['sections', 'pairwise'],
      default: 'sections',
    },
    // Multi-pass voting: how many prompt wordings flagged the pair
    votes: {
      type: Number,
      default: null,
    },
    flaggedBy: {
      type: String,
      enum: ['stage4'],
      default: 'stage4',
    },
  },
  { _id: true }
);

// Code Fix Guide Part 3 — report-level record of which stage raised a flag
const detectionSourceSchema = new mongoose.Schema(
  {
    stage2Flags: { type: Number, default: 0 },
    stage4Flags: { type: Number, default: 0 },
    attribution: {
      type: String,
      enum: ['stage2', 'stage4', 'both', 'none'],
      default: 'none',
    },
  },
  { _id: false }
);

// Settings the pipeline ran with, so evaluation results are reproducible
const pipelineMetaSchema = new mongoose.Schema(
  {
    model: { type: String, default: null },
    consistencyMode: { type: String, default: null },
    consistencyPasses: { type: Number, default: null },
    consistencyMinVotes: { type: Number, default: null },
    confidenceSampling: { type: String, default: null },
    confidenceSamples: { type: Number, default: null },
    pairsChecked: { type: Number, default: null },
    pairsTotal: { type: Number, default: null },
    // Non-fatal problems, e.g. confidence sampling failed after all retries
    warnings: { type: [String], default: [] },
    startedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
  },
  { _id: false }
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
    // F11 — batch job this analysis belongs to (null for single uploads)
    batch: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Batch',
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
    // F15 — 'authenticated' images have no public URL (see utils/imageAccess.js)
    imageDelivery: {
      type: String,
      enum: ['upload', 'authenticated'],
      default: 'upload',
    },
    imageFormat: {
      type: String,
      default: null,
    },
    // H3 — size of the uploaded image in bytes (counted against the user's quota)
    imageBytes: {
      type: Number,
      default: 0,
      min: 0,
    },
    // F39 — who wrote the report, for the research statistics
    reportSource: {
      type: String,
      enum: ['ai', 'human', 'unknown'],
      default: 'unknown',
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
    detectionSource: {
      type: detectionSourceSchema,
      default: null,
    },
    pipelineMeta: {
      type: pipelineMetaSchema,
      default: null,
    },
    // F19 — when this analysis (and its image) is deleted automatically.
    // null = keep until the user deletes it.
    expiresAt: {
      type: Date,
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
analysisSchema.index({ batch: 1 });
analysisSchema.index({ expiresAt: 1 });

module.exports = mongoose.model('Analysis', analysisSchema);