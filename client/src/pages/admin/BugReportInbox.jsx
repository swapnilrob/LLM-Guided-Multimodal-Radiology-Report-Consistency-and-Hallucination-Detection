import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, RefreshCw } from 'lucide-react';
import ReportThread, { SEVERITY_STYLE, STATUS_LABEL, TYPE_LABEL } from '../../components/common/ReportThread';
import { adminReplyToBugReport, getBugReports, updateBugReport } from '../../api/bugReportApi';

const select = 'px-2 py-1.5 text-xs border border-border-light rounded bg-input-bg text-text-dark focus:outline-none focus:border-border-focus';
const SEVERITIES = ['low', 'medium', 'high', 'critical'];

/** F38 — admin inbox for feedback and bug reports. */
export default function BugReportInbox() {
  const [reports, setReports] = useState(null);
  const [counts, setCounts] = useState({});
  const [filter, setFilter] = useState({ status: '', severity: '', type: '' });
  const [openId, setOpenId] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const params = Object.fromEntries(Object.entries(filter).filter(([, v]) => v));
      const data = await getBugReports(params);
      setReports(data.reports);
      setCounts(data.counts);
      setError('');
    } catch {
      setError('The reports could not be loaded.');
    }
  }, [filter]);
  useEffect(() => {
    load();
  }, [load]);

  const replace = (report) => setReports((prev) => prev.map((r) => (r._id === report._id ? report : r)));
  const change = async (id, changes) => {
    try {
      replace((await updateBugReport(id, changes)).report);
      setError('');
    } catch (err) {
      setError(err.response?.data?.message || 'The change could not be saved.');
    }
  };

  return (
    <div className="space-y-3">
      <div className="bg-chrome-section px-4 py-2 flex items-center justify-between">
        <h2 className="text-white text-xs font-semibold uppercase tracking-wide">F38 — Feedback and Bug Reports</h2>
        <button onClick={load} className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide bg-white text-chrome-section px-3 py-1">
          <RefreshCw className="w-3 h-3" /> Refresh
        </button>
      </div>
      <div className="bg-panel border border-border-light p-3 flex flex-wrap items-center gap-2">
        <select aria-label="Status" value={filter.status} onChange={(e) => setFilter({ ...filter, status: e.target.value })} className={select}>
          <option value="">All statuses</option>
          {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v} ({counts[k] ?? 0})</option>)}
        </select>
        <select aria-label="Severity" value={filter.severity} onChange={(e) => setFilter({ ...filter, severity: e.target.value })} className={select}>
          <option value="">All severities</option>
          {SEVERITIES.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <select aria-label="Type" value={filter.type} onChange={(e) => setFilter({ ...filter, type: e.target.value })} className={select}>
          <option value="">All types</option>
          {Object.entries(TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>
      {error && <p role="alert" className="text-sm text-status-hallucinated">{error}</p>}
      <div className="bg-panel border border-border-light divide-y divide-border-light">
        {!reports && !error && <p className="p-8 text-center text-sm text-text-medium">Loading reports...</p>}
        {reports?.length === 0 && <p className="p-8 text-center text-sm text-text-medium">No reports.</p>}
        {reports?.map((r) => (
          <div key={r._id}>
            <div className="flex flex-wrap items-center gap-3 px-4 py-3">
              <button onClick={() => setOpenId(openId === r._id ? null : r._id)} aria-expanded={openId === r._id} className="flex-1 min-w-[200px] flex items-center gap-2 text-left">
                {openId === r._id ? <ChevronDown className="w-4 h-4 text-text-light shrink-0" /> : <ChevronRight className="w-4 h-4 text-text-light shrink-0" />}
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-text-dark truncate">{r.title}</span>
                  <span className="block text-xs text-text-medium">
                    {TYPE_LABEL[r.type]} · {r.user?.fullName || 'Deleted user'} · {new Date(r.createdAt).toLocaleString()}{r.page ? ` · ${r.page}` : ''}
                  </span>
                </span>
              </button>
              <span className={`px-2 py-0.5 text-xs font-semibold rounded-full uppercase ${SEVERITY_STYLE[r.severity]}`}>{r.severity}</span>
              <select aria-label={`Severity of ${r.title}`} value={r.severity} onChange={(e) => change(r._id, { severity: e.target.value })} className={select}>
                {SEVERITIES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
              <select aria-label={`Status of ${r.title}`} value={r.status} onChange={(e) => change(r._id, { status: e.target.value })} className={select}>
                {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            {openId === r._id && (
              <ReportThread report={r} onReply={async (text) => replace((await adminReplyToBugReport(r._id, text)).report)} />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
