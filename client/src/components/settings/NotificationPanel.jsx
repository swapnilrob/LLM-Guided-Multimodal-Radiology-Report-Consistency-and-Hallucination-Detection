import { useEffect, useState } from 'react';
import SectionHeader from '../common/SectionHeader';
import { getPreferences, updatePreferences } from '../../api/preferencesApi';

/** F28 — which events arrive in the app and by email. Every click is saved. */
export default function NotificationPanel({ number }) {
  const [events, setEvents] = useState([]);
  const [emailAvailable, setEmailAvailable] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    getPreferences()
      .then((data) => {
        setEvents(data.events);
        setEmailAvailable(data.emailAvailable);
      })
      .catch(() => setError('Your notification settings could not be loaded.'));
  }, []);

  const change = async (type, channel, value) => {
    const apply = (v) => setEvents((prev) => prev.map((e) => (e.type === type ? { ...e, [channel]: v } : e)));
    apply(value);
    setError('');
    try {
      await updatePreferences({ notifications: { [type]: { [channel]: value } } });
    } catch {
      apply(!value);
      setError('That change could not be saved.');
    }
  };

  return (
    <div className="bg-panel rounded border border-border-light overflow-hidden">
      <SectionHeader number={number} title="NOTIFICATIONS" />
      <div className="p-4">
        {error && <p role="alert" className="text-sm text-status-hallucinated mb-2">{error}</p>}
        {!emailAvailable && (
          <p className="text-xs text-text-medium mb-2">Email is not set up on this server, so only in-app notifications arrive.</p>
        )}
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border-light text-xs text-text-medium">
              <th className="text-left font-semibold py-2">Event</th>
              <th className="font-semibold py-2 w-20">In app</th>
              <th className="font-semibold py-2 w-20">Email</th>
            </tr>
          </thead>
          <tbody>
            {events.map((e) => (
              <tr key={e.type} className="border-b border-border-light last:border-b-0">
                <td className="py-2 text-text-dark">{e.label}</td>
                {['inApp', 'email'].map((channel) => (
                  <td key={channel} className="py-2 text-center">
                    <input
                      type="checkbox"
                      aria-label={`${e.label}: ${channel === 'inApp' ? 'in app' : 'email'}`}
                      checked={e[channel]}
                      disabled={channel === 'email' && !emailAvailable}
                      onChange={(ev) => change(e.type, channel, ev.target.checked)}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="text-xs text-text-medium mt-2">Notifications older than 30 days move to the archive.</p>
      </div>
    </div>
  );
}
