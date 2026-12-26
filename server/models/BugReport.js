const mongoose = require('mongoose');

// F38 — feedback and bug reports sent from inside the app
const bugReportSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    type: { type: String, enum: ['bug', 'feedback', 'feature'], default: 'bug' },
    title: { type: String, required: true, trim: true, maxlength: 150 },
    description: { type: String, required: true, trim: true, maxlength: 5000 },
    page: { type: String, default: null, maxlength: 300 }, // where it was sent from
    severity: { type: String, enum: ['low', 'medium', 'high', 'critical'], default: 'medium' },
    status: { type: String, enum: ['open', 'in_progress', 'resolved'], default: 'open' },
    replies: [
      {
        author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
        fromAdmin: { type: Boolean, default: false },
        text: { type: String, required: true, trim: true, maxlength: 5000 },
        createdAt: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true }
);

bugReportSchema.index({ status: 1, createdAt: -1 });
bugReportSchema.index({ user: 1, createdAt: -1 });

module.exports = mongoose.model('BugReport', bugReportSchema);
