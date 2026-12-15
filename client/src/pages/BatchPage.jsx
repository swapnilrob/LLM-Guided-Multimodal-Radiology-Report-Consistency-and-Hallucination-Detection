import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Plus,
  Trash2,
  Image as ImageIcon,
  Loader2,
  AlertCircle,
  Layers,
  Users,
  ChevronRight,
  ShieldCheck,
} from 'lucide-react';
import Layout from '../components/layout/Layout';
import SectionHeader from '../components/common/SectionHeader';
import { createBatch, getMyBatches } from '../api/batchApi';
import { getMyTeams } from '../api/teamApi';
import { getMyRetention } from '../api/retentionApi';
import DataHandlingNotice from '../components/common/DataHandlingNotice';

const MAX_ITEMS = 10;
const MIN_ITEMS = 2;
const MAX_SIZE_MB = 10;
const ALLOWED_TYPES = ['image/jpeg', 'image/png'];

let nextKey = 1;
const emptyItem = () => ({ key: nextKey++, file: null, reportText: '', error: '' });

/**
 * F11 — upload several image–report pairs as one batch job.
 * The batch is processed in order on the server; results are ranked by
 * reliability score on the batch results page.
 */
export default function BatchPage() {
  const navigate = useNavigate();
  const [items, setItems] = useState([emptyItem(), emptyItem()]);
  const [name, setName] = useState('');
  const [teams, setTeams] = useState([]);
  const [teamId, setTeamId] = useState('');
  const [batches, setBatches] = useState([]);
  const [batchesLoading, setBatchesLoading] = useState(true);
  const [retentionDays, setRetentionDays] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const fileInputs = useRef({});

  useEffect(() => {
    getMyTeams().then((d) => setTeams(d.teams || [])).catch(() => setTeams([]));
    getMyRetention().then((d) => setRetentionDays(d.effectiveRetentionDays ?? null)).catch(() => {});
    getMyBatches()
      .then((d) => setBatches(d.batches || []))
      .catch(() => setBatches([]))
      .finally(() => setBatchesLoading(false));
  }, []);

  const updateItem = (key, changes) =>
    setItems((prev) => prev.map((item) => (item.key === key ? { ...item, ...changes } : item)));

  const handleFile = (key, file) => {
    if (!file) return;
    if (!ALLOWED_TYPES.includes(file.type)) {
      updateItem(key, { error: 'Only JPEG and PNG images are accepted.' });
      return;
    }
    if (file.size > MAX_SIZE_MB * 1024 * 1024) {
      updateItem(key, { error: `File size must be under ${MAX_SIZE_MB}MB.` });
      return;
    }
    updateItem(key, { file, error: '' });
  };

  const addItem = () => setItems((prev) => (prev.length >= MAX_ITEMS ? prev : [...prev, emptyItem()]));
  const removeItem = (key) => setItems((prev) => (prev.length <= MIN_ITEMS ? prev : prev.filter((i) => i.key !== key)));

  const ready = items.filter((i) => i.file && i.reportText.trim());
  const incomplete = items.filter((i) => (i.file && !i.reportText.trim()) || (!i.file && i.reportText.trim()));
  const canSubmit = ready.length >= MIN_ITEMS && incomplete.length === 0 && !submitting;

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setError('');
    setSubmitting(true);
    try {
      const data = await createBatch(ready, { name: name.trim(), teamId });
      navigate(`/batch/${data.batch._id}`);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not start the batch. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Layout>
      <div className="max-w-5xl mx-auto space-y-4">
        <div>
          <h1 className="text-xl font-bold text-text-dark">Batch Analysis</h1>
          <p className="text-sm text-text-medium mt-0.5">
            Upload {MIN_ITEMS}–{MAX_ITEMS} chest X-rays with their reports. They are analysed one after another and
            ranked by reliability score so the weakest reports can be reviewed first.
          </p>
        </div>

        {error && (
          <div className="flex items-start gap-2 p-3 bg-red-50 border border-red-200 rounded text-status-hallucinated text-sm">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="bg-panel rounded border border-border-light overflow-hidden">
          <SectionHeader number="1" title="IMAGE–REPORT PAIRS" />
          <div className="divide-y divide-border-light">
            {items.map((item, index) => (
              <div key={item.key} className="p-4 grid grid-cols-1 md:grid-cols-12 gap-3">
                <div className="md:col-span-1 font-mono text-xs text-text-medium pt-2">#{index + 1}</div>
                <div className="md:col-span-4">
                  <button
                    type="button"
                    onClick={() => fileInputs.current[item.key]?.click()}
                    className={`w-full flex items-center gap-2 px-3 py-2.5 border border-dashed rounded-sm text-sm text-left transition-colors
                      ${item.file ? 'border-accent-teal bg-row-selected text-text-dark' : 'border-border-light bg-input-bg text-text-medium hover:border-accent-teal-light'}`}
                  >
                    <ImageIcon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.file ? item.file.name : 'Choose chest X-ray (JPEG/PNG)'}</span>
                  </button>
                  <input
                    ref={(el) => { fileInputs.current[item.key] = el; }}
                    type="file"
                    accept=".jpg,.jpeg,.png"
                    className="hidden"
                    onChange={(e) => handleFile(item.key, e.target.files[0])}
                  />
                  {item.error && <p className="text-xs text-status-hallucinated mt-1">{item.error}</p>}
                </div>
                <div className="md:col-span-6">
                  <textarea
                    value={item.reportText}
                    onChange={(e) => updateItem(item.key, { reportText: e.target.value })}
                    rows={3}
                    placeholder={'Findings: The lungs are clear bilaterally. No pleural effusion.\n\nImpression: No acute cardiopulmonary abnormality.'}
                    className="w-full bg-input-bg border border-border-light rounded-sm px-3 py-2 text-sm text-text-dark placeholder:text-text-light
                               focus:border-border-focus focus:ring-1 focus:ring-border-focus focus:outline-none resize-y"
                  />
                </div>
                <div className="md:col-span-1 flex md:justify-end">
                  <button
                    type="button"
                    onClick={() => removeItem(item.key)}
                    disabled={items.length <= MIN_ITEMS}
                    aria-label={`Remove pair ${index + 1}`}
                    className="p-2 text-text-medium hover:text-status-hallucinated disabled:opacity-30 disabled:cursor-not-allowed"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
          <div className="p-3 border-t border-border-light flex items-center justify-between">
            <button
              type="button"
              onClick={addItem}
              disabled={items.length >= MAX_ITEMS}
              className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-accent-teal hover:underline disabled:opacity-40 disabled:no-underline"
            >
              <Plus className="w-3.5 h-3.5" />
              Add pair ({items.length}/{MAX_ITEMS})
            </button>
            <span className="text-xs text-text-light">{ready.length} ready</span>
          </div>
        </div>

        <div className="bg-panel rounded border border-border-light overflow-hidden">
          <SectionHeader number="2" title="BATCH DETAILS" />
          <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-text-medium uppercase tracking-wide mb-1">Batch name (optional)</label>
              <input
                type="text"
                value={name}
                maxLength={120}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Ward B — 10 Dec"
                className="w-full bg-input-bg border border-border-light rounded-sm px-3 py-2 text-sm text-text-dark focus:outline-none focus:border-border-focus"
              />
            </div>
            {teams.length > 0 && (
              <div>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-text-medium uppercase tracking-wide mb-1">
                  <Users className="w-3 h-3" /> Team workspace (optional)
                </label>
                <select
                  value={teamId}
                  onChange={(e) => setTeamId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-border-light rounded-sm bg-input-bg text-text-dark focus:outline-none focus:border-border-focus"
                >
                  <option value="">Private — only me</option>
                  {teams.map((t) => (
                    <option key={t._id} value={t._id}>{t.name}</option>
                  ))}
                </select>
              </div>
            )}
          </div>
          <div className="px-4 pb-4">
            <DataHandlingNotice retentionDays={retentionDays} />
          </div>
          <div className="px-4 py-3 border-t border-border-light flex items-center justify-between">
            <p className="text-xs text-text-medium">
              {incomplete.length > 0
                ? `${incomplete.length} pair${incomplete.length === 1 ? ' is' : 's are'} missing an image or a report.`
                : `${ready.length} pair${ready.length === 1 ? '' : 's'} will be analysed.`}
            </p>
            <button
              onClick={handleSubmit}
              disabled={!canSubmit}
              className="flex items-center gap-2 bg-chrome-section text-white px-6 py-2.5 rounded font-semibold text-sm uppercase tracking-wider
                         hover:bg-chrome-section-alt transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Layers className="w-4 h-4" />}
              {submitting ? 'Uploading...' : 'Run Batch'}
            </button>
          </div>
        </div>

        <div className="bg-panel rounded border border-border-light overflow-hidden">
          <SectionHeader number="3" title="YOUR BATCHES" />
          {batchesLoading ? (
            <div className="flex justify-center py-6"><Loader2 className="w-5 h-5 text-accent-teal animate-spin" /></div>
          ) : batches.length === 0 ? (
            <p className="p-4 text-sm text-text-light">No batches yet.</p>
          ) : (
            <ul className="divide-y divide-border-light">
              {batches.map((b) => (
                <li key={b._id}>
                  <button
                    onClick={() => navigate(`/batch/${b._id}`)}
                    className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-row-hover transition-colors"
                  >
                    <ShieldCheck className="w-4 h-4 text-text-light shrink-0" />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm text-text-dark truncate">{b.name || 'Untitled batch'}</p>
                      <p className="text-xs text-text-light">
                        {new Date(b.createdAt).toLocaleString()} · {b.progress.complete}/{b.totalItems} complete
                        {b.progress.failed ? ` · ${b.progress.failed} failed` : ''}
                        {b.progress.pending ? ` · ${b.progress.pending} pending` : ''}
                      </p>
                    </div>
                    <span className="text-[11px] font-semibold uppercase text-text-medium">{b.status}</span>
                    <ChevronRight className="w-4 h-4 text-text-light" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Layout>
  );
}
