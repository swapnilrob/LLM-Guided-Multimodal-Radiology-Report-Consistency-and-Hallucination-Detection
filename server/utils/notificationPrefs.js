// F28 — which events reach a user in the app and by email.
// `email` is the default; every user can change both in Settings.
const NOTIFICATION_EVENTS = {
  analysis_complete: { label: 'Analysis finished', email: false },
  analysis_failed: { label: 'Analysis failed', email: false },
  batch_complete: { label: 'Batch finished', email: true },
  report_shared: { label: 'A report is shared with you', email: true },
  new_comment: { label: 'New comment on your analysis', email: false },
  mention: { label: 'Someone mentions you', email: true },
  announcement: { label: 'Announcements', email: false },
  quota_warning: { label: 'Storage or analysis limit almost reached', email: true },
  new_device: { label: 'Sign-in from a new device or country', email: true },
  data_deleted: { label: 'Data deleted by the retention setting', email: false },
  bug_report: { label: 'New bug report (admins)', email: false },
  report_reply: { label: 'Reply to your bug report', email: true },
  security_alert: { label: 'Unusual activity (admins)', email: true },
};

const getPreferences = (user) => {
  const saved = user?.notificationPrefs || {};
  return Object.fromEntries(
    Object.entries(NOTIFICATION_EVENTS).map(([type, event]) => [
      type,
      {
        inApp: saved[type]?.inApp ?? true,
        email: saved[type]?.email ?? event.email,
      },
    ])
  );
};

module.exports = { NOTIFICATION_EVENTS, getPreferences };
