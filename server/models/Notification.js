const mongoose = require('mongoose');

const notificationSchema = new mongoose.Schema(
  {
    recipient: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    type: {
      type: String,
      enum: [
        'analysis_complete',
        'analysis_failed',
        'batch_complete',
        'report_shared',
        'new_comment',
        'announcement',
        'quota_warning',
        'new_device',
        'data_deleted',
        'mention',
        'bug_report',
        'report_reply',
        'security_alert',
      ],
      required: true,
    },
    message: {
      type: String,
      required: true,
    },
    // Optional in-app path to open when the notification is clicked, e.g. /results/<id>
    link: {
      type: String,
      default: null,
    },
    isRead: {
      type: Boolean,
      default: false,
    },
    // F28 — set automatically after 30 days
    archivedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

notificationSchema.index({ recipient: 1, isRead: 1 });
notificationSchema.index({ recipient: 1, createdAt: -1 });

module.exports = mongoose.model('Notification', notificationSchema);