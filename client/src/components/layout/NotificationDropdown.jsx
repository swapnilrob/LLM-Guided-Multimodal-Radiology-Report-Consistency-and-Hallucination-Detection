import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bell, X, CheckCircle2, AlertTriangle, Info, FileText, MessageSquare, Share2, HardDrive, Megaphone, Monitor,
  AtSign, Bug, ShieldAlert,
} from 'lucide-react';
import { useNotifications } from '../../context/NotificationContext';
import { getNotifications } from '../../api/notificationApi';

const formatTime = (date) => {
  if (!date) return '';
  const diff = Math.floor((Date.now() - new Date(date).getTime()) / 1000);
  if (diff < 60) return 'just now';
  if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} h ago`;
  return new Date(date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
};

const TITLES = {
  analysis_complete: 'Analysis complete',
  analysis_failed: 'Analysis failed',
  report_shared: 'Report shared with you',
  new_comment: 'New comment',
  announcement: 'Announcement',
  quota_warning: 'Storage almost full',
  new_device: 'New sign-in',
  batch_complete: 'Batch complete',
  data_deleted: 'Data deleted (retention)',
  mention: 'You were mentioned',
  bug_report: 'Bug report',
  report_reply: 'Your report',
  security_alert: 'Security alert',
};

export default function NotificationDropdown() {
  const [open, setOpen] = useState(false);
  const [archive, setArchive] = useState(null); // F28 — list of archived notifications, or null
  const dropdownRef = useRef(null);
  const navigate = useNavigate();
  const { notifications, unreadCount, markAllRead, markRead, removeNotification, clearAll } =
    useNotifications();
  const shown = archive || notifications;

  const toggleArchive = async () => {
    if (archive) return setArchive(null);
    try {
      return setArchive((await getNotifications({ archived: true })).notifications);
    } catch {
      return setArchive([]);
    }
  };

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    if (open) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [open]);

  // Mark everything as read shortly after the list is opened
  useEffect(() => {
    if (open && unreadCount > 0) {
      const timer = setTimeout(() => markAllRead(), 1500);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [open, unreadCount, markAllRead]);

  const dismiss = (id, e) => {
    e.stopPropagation();
    if (archive) setArchive((prev) => prev.filter((n) => n._id !== id));
    removeNotification(id);
  };

  const openNotification = (n) => {
    markRead(n._id);
    if (n.link) {
      setOpen(false);
      navigate(n.link);
    }
  };

  const getIcon = (type) => {
    switch (type) {
      case 'analysis_complete': return <CheckCircle2 className="w-4 h-4 text-status-verified shrink-0" />;
      case 'analysis_failed': return <AlertTriangle className="w-4 h-4 text-status-hallucinated shrink-0" />;
      case 'quota_warning': return <HardDrive className="w-4 h-4 text-status-mismatch shrink-0" />;
      case 'new_comment': return <MessageSquare className="w-4 h-4 text-accent-teal shrink-0" />;
      case 'report_shared': return <Share2 className="w-4 h-4 text-accent-teal shrink-0" />;
      case 'announcement': return <Megaphone className="w-4 h-4 text-accent-teal shrink-0" />;
      case 'new_device': return <Monitor className="w-4 h-4 text-status-mismatch shrink-0" />;
      case 'batch_complete': return <Info className="w-4 h-4 text-accent-teal shrink-0" />;
      case 'data_deleted': return <HardDrive className="w-4 h-4 text-text-medium shrink-0" />;
      case 'mention': return <AtSign className="w-4 h-4 text-accent-teal shrink-0" />;
      case 'bug_report':
      case 'report_reply': return <Bug className="w-4 h-4 text-accent-teal shrink-0" />;
      case 'security_alert': return <ShieldAlert className="w-4 h-4 text-status-hallucinated shrink-0" />;
      default: return <FileText className="w-4 h-4 text-text-medium shrink-0" />;
    }
  };

  return (
    <div className="relative" ref={dropdownRef}>
      <button
        onClick={() => setOpen(!open)}
        aria-label={`Notifications${unreadCount > 0 ? `, ${unreadCount} unread` : ''}`}
        aria-expanded={open}
        className="flex items-center gap-1.5 text-white/60 hover:text-white transition-colors relative"
      >
        <Bell className="w-4 h-4" />
        <span className="text-xs tracking-wider font-semibold">NOTIFICATIONS</span>
        {unreadCount > 0 && (
          <span className="absolute -top-2.5 left-2 bg-red-500 text-white text-[0.625rem] rounded-full min-w-4 h-4 px-1 flex items-center justify-center">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-10 w-80 bg-panel rounded border border-border-light shadow-lg z-50">
          <div className="flex items-center justify-between px-4 py-2.5 border-b border-border-light">
            <h3 className="text-sm font-semibold text-text-dark">{archive ? 'Archive' : 'Notifications'}</h3>
            {!archive && notifications.length > 0 && (
              <button onClick={clearAll} className="text-xs text-accent-teal hover:underline">Clear all</button>
            )}
          </div>

          <div className="max-h-80 overflow-y-auto">
            {shown.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-8">
                <Bell className="w-6 h-6 text-text-light mb-2" />
                <p className="text-xs text-text-medium">No notifications</p>
              </div>
            ) : (
              shown.map((notification) => (
                <div
                  key={notification._id}
                  role={notification.link ? 'button' : undefined}
                  tabIndex={notification.link ? 0 : undefined}
                  onClick={() => openNotification(notification)}
                  onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && openNotification(notification)}
                  className={`flex items-start gap-3 px-4 py-3 border-b border-border-light transition-colors
                             ${notification.link ? 'cursor-pointer hover:bg-row-hover' : ''}
                             ${notification.isRead ? 'bg-panel' : 'bg-row-selected'}`}
                >
                  <div className="mt-0.5">{getIcon(notification.type)}</div>
                  <div className="flex-1 min-w-0">
                    <p className={`text-xs font-semibold ${notification.isRead ? 'text-text-medium' : 'text-text-dark'}`}>
                      {TITLES[notification.type] || 'Notification'}
                    </p>
                    <p className="text-xs text-text-medium mt-0.5 leading-relaxed">{notification.message}</p>
                    <p className="text-[0.625rem] text-text-light mt-1">{formatTime(notification.createdAt)}</p>
                  </div>
                  <button
                    onClick={(e) => dismiss(notification._id, e)}
                    className="text-text-light hover:text-text-medium transition-colors shrink-0"
                    title="Dismiss"
                    aria-label="Dismiss"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))
            )}
          </div>
          <button onClick={toggleArchive} className="w-full py-2 text-xs text-accent-teal hover:bg-row-hover border-t border-border-light">
            {archive ? 'Back to notifications' : 'Older than 30 days'}
          </button>
        </div>
      )}
    </div>
  );
}
