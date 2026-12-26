const mongoose = require('mongoose');

const auditLogSchema = new mongoose.Schema(
  {
    actionType: {
      type: String,
      required: true,
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    ipAddress: {
      type: String,
      default: null,
    },
    details: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
  },
  {
    timestamps: true,
  }
);

auditLogSchema.index({ user: 1 });
auditLogSchema.index({ createdAt: -1 });
auditLogSchema.index({ actionType: 1, ipAddress: 1, createdAt: -1 });

// F21 — append-only: entries can be added and read, never changed or removed
const refuse = async () => {
  throw new Error('The audit log is append-only');
};
auditLogSchema.pre(
  [
    'updateOne',
    'updateMany',
    'findOneAndUpdate',
    'findOneAndReplace',
    'replaceOne',
    'deleteOne',
    'deleteMany',
    'findOneAndDelete',
  ],
  { document: false, query: true },
  refuse
);
auditLogSchema.pre('deleteOne', { document: true, query: false }, refuse);
auditLogSchema.pre('save', async function () {
  if (!this.isNew) await refuse();
});

// F21 — with AUDIT_MONGODB_URI the log is kept in its own database
const connection = process.env.AUDIT_MONGODB_URI
  ? mongoose.createConnection(process.env.AUDIT_MONGODB_URI)
  : mongoose;
if (connection !== mongoose) {
  connection.on('error', (error) => console.error('Audit database error:', error.message));
}

module.exports = connection.model('AuditLog', auditLogSchema);
