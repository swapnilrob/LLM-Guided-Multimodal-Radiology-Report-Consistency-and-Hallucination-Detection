const Notification = require('../models/Notification');
const User = require('../models/User');
const { getIO, userRoom } = require('./realtime');
const { NOTIFICATION_EVENTS, getPreferences } = require('./notificationPrefs');
const { sendEmail } = require('./mailer');

const FIELDS = 'email notificationPrefs accountStatus';

const loadRecipients = async (ids) => {
  try {
    const users = await User.find({ _id: { $in: ids } }).select(FIELDS).lean();
    return new Map(users.map((u) => [String(u._id), u]));
  } catch {
    return new Map(); // preferences unavailable — use the defaults, without email
  }
};

/**
 * F28 — sends the same notification to many users, in the app and by email,
 * as each user chose in Settings. Never throws: a failed notification must not
 * break the main action. Emails are sent in the background.
 */
const notifyMany = async (recipients, type, message, link = null) => {
  try {
    if (!recipients || recipients.length === 0) return [];
    const users = await loadRecipients(recipients);
    const inApp = [];
    for (const id of recipients) {
      const user = users.get(String(id));
      const prefs = getPreferences(user)[type] || { inApp: true, email: false };
      if (prefs.inApp) inApp.push(id);
      if (prefs.email && user?.email && user.accountStatus === 'active') {
        sendEmail({ to: user.email, subject: NOTIFICATION_EVENTS[type]?.label || 'Notification', message, link });
      }
    }
    if (inApp.length === 0) return [];
    const docs = await Notification.insertMany(
      inApp.map((recipient) => ({ recipient, type, message, link }))
    );
    const io = getIO();
    if (io) {
      docs.forEach((doc) => io.to(userRoom(doc.recipient)).emit('notification', doc.toJSON()));
    }
    return docs;
  } catch (error) {
    console.error('Failed to create notifications:', error.message);
    return [];
  }
};

/** One user. Returns the notification, or null when it was not created. */
const notify = async (recipient, type, message, link = null) => {
  if (!recipient) return null;
  const [notification] = await notifyMany([recipient], type, message, link);
  return notification || null;
};

/** Every active admin (security alerts, bug reports). */
const notifyAdmins = async (type, message, link = null) => {
  try {
    const admins = await User.find({ role: 'admin', accountStatus: 'active' }).select('_id').lean();
    return await notifyMany(admins.map((a) => a._id), type, message, link);
  } catch (error) {
    console.error('Failed to notify admins:', error.message);
    return [];
  }
};

module.exports = { notify, notifyMany, notifyAdmins };
