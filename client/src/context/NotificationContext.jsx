import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { useAuth } from './AuthContext';
import {
  getNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  deleteNotification,
  clearNotifications,
} from '../api/notificationApi';
import { getActiveAnnouncements } from '../api/announcementApi';
import { connectSocket, getSocket } from '../utils/socket';

const NotificationContext = createContext(null);

const DISMISSED_KEY = 'dismissedAnnouncements';
const readDismissed = () => {
  try {
    return JSON.parse(localStorage.getItem(DISMISSED_KEY) || '[]');
  } catch {
    return [];
  }
};

/**
 * H5 / H6 — loads the user's notifications and active announcements once per
 * sign-in (not on every page change) and keeps them live over Socket.io.
 */
export function NotificationProvider({ children }) {
  const { isAuthenticated, user } = useAuth();
  const userId = user?._id;

  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [announcements, setAnnouncements] = useState([]);
  const [dismissed, setDismissed] = useState(readDismissed);

  const loadNotifications = useCallback(async () => {
    try {
      const data = await getNotifications();
      setNotifications(data.notifications || []);
      setUnreadCount(data.unreadCount || 0);
    } catch {
      // non-critical
    }
  }, []);

  const loadAnnouncements = useCallback(async () => {
    try {
      const data = await getActiveAnnouncements();
      setAnnouncements(data.announcements || []);
    } catch {
      // non-critical
    }
  }, []);

  // Load once after sign-in; clear on sign-out
  useEffect(() => {
    if (!isAuthenticated || !userId) {
      setNotifications([]);
      setUnreadCount(0);
      setAnnouncements([]);
      return undefined;
    }

    loadNotifications();
    loadAnnouncements();

    const socket = connectSocket();
    const onNotification = (n) => {
      setNotifications((prev) => (prev.some((p) => p._id === n._id) ? prev : [n, ...prev]));
      if (!n.isRead) setUnreadCount((c) => c + 1);
    };
    const onAnnouncement = () => loadAnnouncements();
    socket.on('notification', onNotification);
    socket.on('announcement', onAnnouncement);

    return () => {
      const s = getSocket();
      s.off('notification', onNotification);
      s.off('announcement', onAnnouncement);
    };
  }, [isAuthenticated, userId, loadNotifications, loadAnnouncements]);

  const markAllRead = useCallback(async () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
    setUnreadCount(0);
    try {
      await markAllNotificationsRead();
    } catch {
      loadNotifications();
    }
  }, [loadNotifications]);

  const markRead = useCallback(
    async (id) => {
      const target = notifications.find((n) => n._id === id);
      if (!target || target.isRead) return;
      setNotifications((prev) => prev.map((n) => (n._id === id ? { ...n, isRead: true } : n)));
      setUnreadCount((c) => Math.max(0, c - 1));
      try {
        await markNotificationRead(id);
      } catch {
        // ignore
      }
    },
    [notifications]
  );

  const removeNotification = useCallback(
    async (id) => {
      const target = notifications.find((n) => n._id === id);
      setNotifications((prev) => prev.filter((n) => n._id !== id));
      if (target && !target.isRead) setUnreadCount((c) => Math.max(0, c - 1));
      try {
        await deleteNotification(id);
      } catch {
        // ignore
      }
    },
    [notifications]
  );

  const clearAll = useCallback(async () => {
    setNotifications([]);
    setUnreadCount(0);
    try {
      await clearNotifications();
    } catch {
      loadNotifications();
    }
  }, [loadNotifications]);

  const dismissAnnouncement = useCallback((id) => {
    setDismissed((prev) => {
      const next = [...new Set([...prev, id])].slice(-50);
      try {
        localStorage.setItem(DISMISSED_KEY, JSON.stringify(next));
      } catch {
        // storage unavailable — dismissal lasts until reload
      }
      return next;
    });
  }, []);

  const visibleAnnouncements = announcements.filter((a) => !dismissed.includes(a._id));

  return (
    <NotificationContext.Provider
      value={{
        notifications,
        unreadCount,
        markAllRead,
        markRead,
        removeNotification,
        clearAll,
        reloadNotifications: loadNotifications,
        announcements: visibleAnnouncements,
        dismissAnnouncement,
      }}
    >
      {children}
    </NotificationContext.Provider>
  );
}

export function useNotifications() {
  const context = useContext(NotificationContext);
  if (!context) {
    throw new Error('useNotifications must be used inside a NotificationProvider');
  }
  return context;
}
