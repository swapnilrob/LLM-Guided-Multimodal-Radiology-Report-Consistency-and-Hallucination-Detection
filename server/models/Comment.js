const mongoose = require('mongoose');

const commentSchema = new mongoose.Schema(
  {
    analysis: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Analysis',
      required: true,
    },
    claimId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    // F43 — or a consistency violation, or an area of the X-ray (percentages)
    violationId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    region: {
      type: new mongoose.Schema(
        {
          x: { type: Number, min: 0, max: 100, required: true },
          y: { type: Number, min: 0, max: 100, required: true },
          width: { type: Number, min: 0, max: 100, required: true },
          height: { type: Number, min: 0, max: 100, required: true },
        },
        { _id: false }
      ),
      default: null,
    },
    author: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    text: {
      type: String,
      required: true,
      trim: true,
    },
    parentComment: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Comment',
      default: null,
    },
    mentions: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
      },
    ],
  },
  {
    timestamps: true,
  }
);

commentSchema.index({ analysis: 1 });

module.exports = mongoose.model('Comment', commentSchema);