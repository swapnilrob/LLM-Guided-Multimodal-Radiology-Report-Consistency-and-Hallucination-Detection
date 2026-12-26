import { useEffect, useState } from 'react';
import { Check, Copy, Loader2 } from 'lucide-react';
import SectionHeader from '../common/SectionHeader';
import { API_BASE_URL } from '../../api/axios';
import { createApiKey, getApiKeys, revokeApiKey } from '../../api/apiKeyApi';

const SCOPES = [
  ['read:analyses', 'Read analyses'],
  ['write:analyses', 'Submit analyses'],
  ['read:teams', 'Read teams'],
];
const input =
  'w-full bg-input-bg border border-border-light rounded px-3 py-2 text-sm text-text-dark placeholder:text-text-light focus:border-border-focus focus:outline-none';

/** F45 — API keys for hospital systems. */
export default function ApiAccessPanel({ number }) {
  const [keys, setKeys] = useState([]);
  const [form, setForm] = useState({ name: '', institution: '', expiryDays: '90', scopes: ['read:analyses'] });
  const [created, setCreated] = useState(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = () =>
    getApiKeys()
      .then((data) => setKeys(data.apiKeys.filter((k) => !k.revoked)))
      .catch(() => setError('Your API keys could not be loaded.'));
  useEffect(() => {
    load();
  }, []);

  const create = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setCopied(false);
    try {
      const data = await createApiKey({ ...form, expiryDays: Number(form.expiryDays) || undefined });
      setCreated(data.apiKey);
      setForm((prev) => ({ ...prev, name: '' }));
      load();
    } catch (err) {
      setError(err.response?.data?.message || 'The key could not be created.');
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (key) => {
    if (!window.confirm(`Revoke "${key.name}"? Systems using it stop working at once.`)) return;
    try {
      await revokeApiKey(key._id);
      setKeys((prev) => prev.filter((k) => k._id !== key._id));
    } catch {
      setError('The key could not be revoked.');
    }
  };

  const toggleScope = (scope) =>
    setForm((prev) => ({
      ...prev,
      scopes: prev.scopes.includes(scope) ? prev.scopes.filter((s) => s !== scope) : [...prev.scopes, scope],
    }));

  return (
    <div className="bg-panel rounded border border-border-light overflow-hidden">
      <SectionHeader number={number} title="API ACCESS" />
      <div className="p-4 space-y-4">
        <p className="text-sm text-text-medium">
          Connect a hospital system to this platform.{' '}
          <a href={`${API_BASE_URL}/docs`} target="_blank" rel="noreferrer" className="text-accent-teal underline">API documentation</a>
        </p>
        {error && <p role="alert" className="text-sm text-status-hallucinated">{error}</p>}
        {created && (
          <div className="border border-status-mismatch rounded p-3 space-y-2">
            <p className="text-sm font-semibold text-text-dark">Copy the key for "{created.name}" now. It is not shown again.</p>
            <div className="flex gap-2">
              <input readOnly aria-label="New API key" value={created.key} className={`${input} font-mono`} />
              <button
                type="button"
                onClick={() => navigator.clipboard.writeText(created.key).then(() => setCopied(true)).catch(() => {})}
                className="px-3 py-2 text-xs font-semibold bg-accent-teal text-white rounded flex items-center gap-1"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          </div>
        )}
        <form onSubmit={create} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input required aria-label="Key name" maxLength={80} placeholder="Key name" value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })} className={input} />
            <input aria-label="Institution" maxLength={120} placeholder="Institution" value={form.institution}
              onChange={(e) => setForm({ ...form, institution: e.target.value })} className={input} />
            <select aria-label="Valid for" value={form.expiryDays} onChange={(e) => setForm({ ...form, expiryDays: e.target.value })} className={input}>
              <option value="30">Valid for 30 days</option>
              <option value="90">Valid for 90 days</option>
              <option value="365">Valid for 1 year</option>
              <option value="">No end date</option>
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            {SCOPES.map(([scope, label]) => (
              <label key={scope} className="flex items-center gap-1.5 text-sm text-text-dark cursor-pointer">
                <input type="checkbox" checked={form.scopes.includes(scope)} onChange={() => toggleScope(scope)} />
                {label}
              </label>
            ))}
            <button type="submit" disabled={busy || !form.name.trim() || form.scopes.length === 0}
              className="ml-auto flex items-center gap-2 bg-chrome-section text-white px-4 py-2 rounded text-xs font-semibold uppercase tracking-wider hover:bg-chrome-section-alt disabled:opacity-50">
              {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}Create key
            </button>
          </div>
        </form>
        {keys.length > 0 && (
          <ul className="border border-border-light rounded-sm divide-y divide-border-light">
            {keys.map((k) => (
              <li key={k._id} className="flex items-center gap-3 px-3 py-2.5">
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-text-dark truncate">{k.name}{k.institution ? ` — ${k.institution}` : ''}</p>
                  <p className="text-xs text-text-medium">
                    <span className="font-mono">{k.keyPrefix}…</span> · {k.scopes.join(', ')} ·{' '}
                    {k.expiresAt ? `ends ${new Date(k.expiresAt).toLocaleDateString()}` : 'no end date'} ·{' '}
                    {k.lastUsedAt ? `last used ${new Date(k.lastUsedAt).toLocaleDateString()}` : 'never used'}
                  </p>
                </div>
                <button type="button" onClick={() => revoke(k)} className="text-xs font-semibold text-status-hallucinated hover:underline">Revoke</button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
