const Notification = require('../models/Notification');
const { getIO, userRoom } = require('./realtime');

/**
 * H5 — creates a notification for one user and pushes it over Socket.io.
 * Never throws: a failed notification must not break the main action.
 */
const notify = async (recipient, type, message, link = null) => {
  try {
    if (!recipient) return null;
    const notification = await Notification.create({ recipient, type, message, link });
    const io = getIO();
    if (io) {
      io.to(userRoom(recipient)).emit('notification', notification.toJSON());
    }
    return notification;
  } catch (error) {
    console.error('Failed to create notification:', error.message);
    return null;
  }
};

/**
 * Creates the same notification for many users at once (e.g. announcements).
 */
const notifyMany = async (recipients, type, message, link = null) => {
  try {
    if (!recipients || recipients.length === 0) return [];
    const docs = await Notification.insertMany(
      recipients.map((recipient) => ({ recipient, type, message, link }))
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

module.exports = { notify, notifyMany };
