const mongoose = require('mongoose');

// F11 — a batch job: several image–report pairs uploaded together and
// processed one after another. Progress is read from the analyses themselves.
const batchSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    name: {
      type: String,
      trim: true,
      maxlength: 120,
      default: null,
    },
    team: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Team',
      default: null,
    },
    // In upload order (the processing order)
    analyses: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Analysis',
      },
    ],
    totalItems: {
      type: Number,
      required: true,
      min: 1,
    },
    status: {
      type: String,
      enum: ['queued', 'running', 'complete'],
      default: 'queued',
    },
    completedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

batchSchema.index({ user: 1, createdAt: -1 });

module.exports = mongoose.model('Batch', batchSchema);
