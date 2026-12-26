const mongoose = require('mongoose');
const Notification = require('../models/Notification');

// GET /api/notifications — latest notifications for the current user
const getMyNotifications = async (req, res, next) => {
  try {
    const limit = Math.min(parseInt(req.query.limit, 10) || 30, 100);
    // F28 — ?archived=true lists the ones older than 30 days
    const archivedAt = req.query.archived === 'true' ? { $ne: null } : null;
    const [notifications, unreadCount] = await Promise.all([
      Notification.find({ recipient: req.user._id, archivedAt }).sort({ createdAt: -1 }).limit(limit),
      Notification.countDocuments({ recipient: req.user._id, isRead: false, archivedAt: null }),
    ]);
    res.status(200).json({ success: true, unreadCount, notifications });
  } catch (error) {
    next(error);
  }
};

// F28 — archives notifications older than 30 days (run on a timer)
const archiveOldNotifications = async (now = new Date()) => {
  const result = await Notification.updateMany(
    { archivedAt: null, createdAt: { $lte: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000) } },
    { $set: { archivedAt: now, isRead: true } }
  );
  return result.modifiedCount || 0;
};

// PATCH /api/notifications/read-all
const markAllRead = async (req, res, next) => {
  try {
    await Notification.updateMany(
      { recipient: req.user._id, isRead: false },
      { $set: { isRead: true } }
    );
    res.status(200).json({ success: true });
  } catch (error) {
    next(error);
  }
};

// PATCH /api/notifications/:id/read
const markRead = async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ success: false, message: 'Notification not found' });
    }
    const notification = await Notification.findOneAndUpdate(
      { _id: req.params.id, recipient: req.user._id },
      { $set: { isRead: true } },
      { returnDocument: 'after' }
    );
    if (!notification) {
      return res.status(404).json({ success: false, message: 'Notification not found' });
    }
    res.status(200).json({ success: true, notification });
  } catch (error) {
    next(error);
  }
};

// DELETE /api/notifications/:id
const deleteNotification = async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ success: false, message: 'Notification not found' });
    }
    const result = await Notification.deleteOne({ _id: req.params.id, recipient: req.user._id });
    if (result.deletedCount === 0) {
      return res.status(404).json({ success: false, message: 'Notification not found' });
    }
    res.status(200).json({ success: true });
  } catch (error) {
    next(error);
  }
};

// DELETE /api/notifications — clear all of the current user's notifications
const clearNotifications = async (req, res, next) => {
  try {
    await Notification.deleteMany({ recipient: req.user._id });
    res.status(200).json({ success: true });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  archiveOldNotifications,
  getMyNotifications,
  markAllRead,
  markRead,
  deleteNotification,
  clearNotifications,
};
