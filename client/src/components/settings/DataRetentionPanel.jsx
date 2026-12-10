import { useEffect, useState } from 'react';
import { Check, AlertCircle, Loader2, Trash2 } from 'lucide-react';
import SectionHeader from '../common/SectionHeader';
import { getMyRetention, updateMyRetention } from '../../api/retentionApi';

const LABELS = { 7: '7 days', 30: '30 days', 90: '90 days' };

/**
 * F19 — the user's auto-deletion schedule. Analyses (with their X-ray images,
 * comments, shares and annotations) older than the chosen period are deleted
 * permanently. An admin may set a shorter system-wide limit.
 */
export default function DataRetentionPanel({ number = '5' }) {
  const [info, setInfo] = useState(null);
  const [choice, setChoice] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState({ type: '', text: '' });

  useEffect(() => {
    getMyRetention()
      .then((data) => {
        setInfo(data);
        setChoice(data.userRetentionDays ? String(data.userRetentionDays) : '');
      })
      .catch(() => setMessage({ type: 'error', text: 'Could not load your data retention setting.' }))
      .finally(() => setLoading(false));
  }, []);

  const save = async () => {
    const days = choice ? Number(choice) : null;
    if (
      days &&
      !window.confirm(
        `Analyses older than ${days} days — including their X-ray images, comments and annotations — will be deleted permanently. Continue?`
      )
    ) {
      return;
    }
    setSaving(true);
    setMessage({ type: '', text: '' });
    try {
      const data = await updateMyRetention(days);
      setInfo(data);
      setMessage({ type: 'success', text: 'Data retention setting saved.' });
    } catch (err) {
      setMessage({ type: 'error', text: err.response?.data?.message || 'Could not save the setting.' });
    } finally {
      setSaving(false);
    }
  };

  const options = info?.userOptions || [7, 30, 90];
  const unchanged = (info?.userRetentionDays ? String(info.userRetentionDays) : '') === choice;

  return (
    <div className="bg-panel rounded border border-border-light overflow-hidden">
      <SectionHeader number={number} title="DATA RETENTION" />
      <div className="p-4 space-y-3">
        {message.text && (
          <div
            className={`p-3 rounded text-sm flex items-center gap-2 border ${
              message.type === 'success'
                ? 'bg-green-50 border-green-200 text-status-verified'
                : 'bg-red-50 border-red-200 text-status-hallucinated'
            }`}
          >
            {message.type === 'success' ? <Check className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
            {message.text}
          </div>
        )}

        <p className="text-sm text-text-medium">
          Choose how long your analyses are kept. When the period ends, the analysis, its X-ray image, comments,
          shares and annotations are deleted permanently.
        </p>

        {loading ? (
          <Loader2 className="w-5 h-5 text-accent-teal animate-spin" />
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <select
                value={choice}
                onChange={(e) => setChoice(e.target.value)}
                className="px-3 py-2 text-sm border border-border-light rounded-sm bg-input-bg text-text-dark focus:outline-none focus:border-border-focus"
              >
                <option value="">Keep until I delete them</option>
                {options.map((d) => (
                  <option key={d} value={String(d)}>Delete after {LABELS[d] || `${d} days`}</option>
                ))}
              </select>
              <button
                onClick={save}
                disabled={saving || unchanged}
                className="flex items-center gap-2 px-4 py-2 bg-chrome-section text-white rounded text-xs font-semibold uppercase tracking-wider
                           hover:bg-chrome-section-alt transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                Save
              </button>
            </div>
            {info?.systemRetentionDays && (
              <p className="text-xs text-text-medium">
                An administrator has set a system-wide limit of {info.systemRetentionDays} days.
              </p>
            )}
            <p className="text-xs text-text-light">
              Applied now:{' '}
              {info?.effectiveRetentionDays
                ? `analyses are deleted ${info.effectiveRetentionDays} days after upload.`
                : 'analyses are kept until you delete them.'}
            </p>
          </>
        )}
      </div>
    </div>
  );
}
