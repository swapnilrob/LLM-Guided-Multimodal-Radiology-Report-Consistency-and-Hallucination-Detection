import { Megaphone, X } from 'lucide-react';
import { useNotifications } from '../../context/NotificationContext';

// H6 — shows active announcements for the user's role at the top of every page
export default function AnnouncementBanner() {
  const { announcements, dismissAnnouncement } = useNotifications();

  if (!announcements || announcements.length === 0) return null;

  return (
    <div className="space-y-2 mb-3">
      {announcements.map((a) => (
        <div
          key={a._id}
          className="flex items-start gap-3 px-4 py-2.5 bg-panel border border-border-light border-l-[3px] border-l-accent-teal rounded-sm"
        >
          <Megaphone className="w-4 h-4 text-accent-teal mt-0.5 shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-text-dark">{a.title}</p>
            <p className="text-xs text-text-medium mt-0.5 whitespace-pre-wrap">{a.body}</p>
          </div>
          <button
            onClick={() => dismissAnnouncement(a._id)}
            className="text-text-light hover:text-text-dark transition-colors shrink-0"
            title="Dismiss"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ))}
    </div>
  );
}
