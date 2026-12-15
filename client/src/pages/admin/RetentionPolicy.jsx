import { useEffect, useState } from 'react';
import { Save, AlertTriangle, CheckCircle, Info } from 'lucide-react';
import { getRetentionPolicy, updateRetentionPolicy } from '../../api/adminApi';

/**
 * F19 — system-wide retention policy. Every user's analyses are deleted after
 * this many days at the latest (a user may choose a shorter period).
 */
export default function RetentionPolicy() {
  const [days, setDays] = useState('');
  const [saved, setSaved] = useState('');
  const [options, setOptions] = useState([7, 30, 90, 180, 365]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState({ text: '', error: false });

  useEffect(() => {
    getRetentionPolicy()
      .then((res) => {
        const value = res.data.retentionDays ? String(res.data.retentionDays) : '';
        setDays(value);
        setSaved(value);
        if (Array.isArray(res.data.options)) setOptions(res.data.options);
      })
      .catch(() => setMsg({ text: 'Could not load the retention policy.', error: true }))
      .finally(() => setLoading(false));
  }, []);

  const handleSave = async () => {
    const value = days ? Number(days) : null;
    if (
      value &&
      !window.confirm(
        `All analyses older than ${value} days, for every user, will be deleted permanently within the next hour. Continue?`
      )
    ) {
      return;
    }
    setSaving(true);
    try {
      const res = await updateRetentionPolicy(value);
      const next = res.data.retentionDays ? String(res.data.retentionDays) : '';
      setDays(next);
      setSaved(next);
      setMsg({ text: `Policy saved and applied to ${res.data.usersUpdated} users.`, error: false });
    } catch (err) {
      setMsg({ text: err.response?.data?.message || 'Failed to save the policy.', error: true });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="bg-chrome-section px-4 py-2">
        <span className="text-white text-xs font-semibold uppercase tracking-wide">F19 — Data Retention Policy</span>
      </div>

      {msg.text && (
        <div className={`flex items-center gap-3 px-4 py-2 border text-sm ${msg.error ? 'bg-panel border-red-500 text-red-600' : 'bg-row-selected border-accent-teal text-text-dark'}`}>
          {msg.error ? <AlertTriangle className="w-4 h-4 shrink-0" /> : <CheckCircle className="w-4 h-4 shrink-0" />}
          {msg.text}
        </div>
      )}

      <div className="bg-panel border border-border-light p-5 space-y-4">
        <p className="flex items-start gap-2 text-sm text-text-medium max-w-2xl">
          <Info className="w-4 h-4 mt-0.5 shrink-0 text-accent-teal" />
          Analyses, their X-ray images, comments, shares and annotations are deleted permanently when they are older
          than the retention period. Users can choose a shorter period in their Settings; the shorter one applies.
        </p>
        {loading ? (
          <p className="text-sm text-text-medium">Loading...</p>
        ) : (
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="block text-xs font-semibold text-text-medium uppercase tracking-wide mb-1">System-wide limit</label>
              <select
                value={days}
                onChange={(e) => setDays(e.target.value)}
                className="px-3 py-2 text-sm border border-border-light bg-input-bg text-text-dark focus:outline-none focus:border-border-focus"
              >
                <option value="">No system limit</option>
                {options.map((d) => (
                  <option key={d} value={String(d)}>{d} days</option>
                ))}
              </select>
            </div>
            <button
              onClick={handleSave}
              disabled={saving || days === saved}
              className="flex items-center gap-2 px-6 py-2 text-xs font-semibold uppercase tracking-wide bg-chrome-section text-white hover:opacity-90 transition-opacity disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Saving...' : 'Save Policy'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
