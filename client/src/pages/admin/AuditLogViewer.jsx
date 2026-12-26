import { Fragment, useCallback, useEffect, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronUp, Download, Search } from 'lucide-react';
import { getAuditLogs } from '../../api/adminApi';
import { downloadCsv } from '../../utils/download';

const ACTION_TYPES = [
  'security_alert', 'login', 'login_failed', 'login_2fa_failed', 'logout', 'register',
  'password_change', 'password_reset_started', 'password_reset', '2fa_enabled', '2fa_disabled', 'recovery_codes_created',
  'session_revoked', 'sessions_revoked_all', 'refresh_token_reuse',
  'analysis_created', 'batch_created', 'analysis_deleted', 'analysis_auto_deleted', 'analysis_exported', 'clinician_decision',
  'analysis_shared', 'share_revoked', 'analysis_team_changed', 'team_permission_changed',
  'api_key_created', 'api_key_revoked',
  'role_change', 'user_suspended', 'user_deleted', 'users_bulk_suspend', 'users_bulk_activate', 'users_bulk_delete',
  'quota_updated', 'model_config_updated', 'announcement_created', 'bug_report_updated',
  'retention_updated', 'retention_policy_updated',
];
const RED = ['security_alert', 'login_failed', 'login_2fa_failed', 'refresh_token_reuse', 'user_deleted', 'user_suspended', 'users_bulk_delete', 'users_bulk_suspend'];
const EMPTY = { action: '', search: '', ip: '', dateFrom: '', dateTo: '' };
const PAGE_SIZE = 50;
const EXPORT_LIMIT = 5000;

const field = 'text-sm border border-border-light rounded bg-input-bg px-3 py-2 text-text-dark placeholder:text-text-light focus:outline-none focus:border-border-focus';
const words = (action) => (action || '').replace(/_/g, ' ');
const clean = (filter) => Object.fromEntries(Object.entries(filter).filter(([, v]) => v));

/** F35 — the whole audit log: filter, page through, and export. */
export default function AuditLogViewer() {
  const [form, setForm] = useState(EMPTY); // what is typed
  const [filter, setFilter] = useState(EMPTY); // what is shown
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null); // { data, total, pages }
  const [expanded, setExpanded] = useState(null);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await getAuditLogs({ ...clean(filter), page, limit: PAGE_SIZE });
      setData(res.data);
      setError('');
    } catch {
      setError('Could not load audit logs.');
    }
  }, [filter, page]);
  useEffect(() => {
    load();
  }, [load]);

  const apply = (next) => {
    setForm(next);
    setFilter({ ...next });
    setPage(1);
  };
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });

  // Exports everything that matches, not only this page
  const exportCSV = async () => {
    setExporting(true);
    try {
      const res = await getAuditLogs({ ...clean(filter), limit: EXPORT_LIMIT });
      downloadCsv(`audit-log-${Date.now()}.csv`, [
        ['Action', 'User', 'Email', 'IP Address', 'Timestamp', 'Details'],
        ...res.data.data.map((l) => [
          l.actionType, l.user?.fullName ?? 'Unknown', l.user?.email ?? '', l.ipAddress ?? '', l.createdAt, JSON.stringify(l.details ?? {}),
        ]),
      ]);
      setError(res.data.total > EXPORT_LIMIT ? `Only the newest ${EXPORT_LIMIT} of ${res.data.total} entries were exported. Use the dates to export the rest.` : '');
    } catch {
      setError('The export failed. Please try again.');
    } finally {
      setExporting(false);
    }
  };

  const logs = data?.data || [];
  return (
    <div className="space-y-3">
      <div className="bg-chrome-section px-4 py-2">
        <h2 className="text-white text-xs font-semibold uppercase tracking-wide">F35 — System Audit Log</h2>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          apply(form);
        }}
        className="bg-panel border border-border-light p-3 flex flex-wrap items-end gap-2"
      >
        <div className="relative flex-1 min-w-[180px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-text-light" />
          <input type="search" aria-label="Search user, action or IP" placeholder="Search user, action or IP..." value={form.search} onChange={set('search')} className={`${field} w-full pl-9`} />
        </div>
        <select aria-label="Action" value={form.action} onChange={(e) => apply({ ...form, action: e.target.value })} className={field}>
          <option value="">All actions</option>
          {ACTION_TYPES.map((a) => <option key={a} value={a}>{words(a)}</option>)}
        </select>
        <input aria-label="IP address" placeholder="IP address" value={form.ip} onChange={set('ip')} className={`${field} w-32`} />
        <label className="text-xs text-text-medium">From<input type="date" value={form.dateFrom} onChange={set('dateFrom')} className={`${field} block`} /></label>
        <label className="text-xs text-text-medium">To<input type="date" value={form.dateTo} onChange={set('dateTo')} className={`${field} block`} /></label>
        <button type="submit" className="px-4 py-2 text-xs font-semibold uppercase tracking-wide bg-chrome-section text-white rounded hover:bg-chrome-section-alt">Search</button>
        <button type="button" onClick={() => apply(EMPTY)} className="px-3 py-2 text-xs font-semibold uppercase tracking-wide border border-border-light rounded text-text-dark hover:bg-row-hover">Clear</button>
        <button type="button" onClick={exportCSV} disabled={exporting} className="flex items-center gap-2 px-3 py-2 text-xs font-semibold uppercase tracking-wide border border-border-light rounded text-text-dark hover:bg-row-hover disabled:opacity-50">
          <Download className="w-3.5 h-3.5" />{exporting ? 'Exporting...' : 'Export CSV'}
        </button>
      </form>

      {error && (
        <p role="alert" className="bg-panel border border-border-light p-3 flex items-center gap-2 text-sm text-text-dark">
          <AlertTriangle className="w-4 h-4 text-status-hallucinated shrink-0" />{error}
        </p>
      )}

      <div className="bg-panel border border-border-light overflow-x-auto">
        {!data && !error ? (
          <p className="p-8 text-center text-text-medium text-sm">Loading audit logs...</p>
        ) : logs.length === 0 ? (
          <p className="p-8 text-center text-text-medium text-sm">No log entries found.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border-light text-left text-xs text-text-medium uppercase tracking-wide">
                {['Action', 'User', 'IP Address', 'Timestamp', 'Details'].map((h) => <th key={h} className="px-4 py-3 font-semibold">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {logs.map((log) => (
                <Fragment key={log._id}>
                  <tr className="border-b border-border-light hover:bg-row-hover">
                    <td className="px-4 py-2.5">
                      <span className={`px-2 py-0.5 text-xs font-semibold rounded uppercase whitespace-nowrap ${RED.includes(log.actionType) ? 'bg-status-hallucinated text-white' : 'border border-border-light text-text-dark'}`}>
                        {words(log.actionType)}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-text-dark">{log.user?.fullName ?? 'Unknown'}</td>
                    <td className="px-4 py-2.5 text-text-medium font-mono text-xs">{log.ipAddress ?? '—'}</td>
                    <td className="px-4 py-2.5 text-text-medium text-xs whitespace-nowrap">{new Date(log.createdAt).toLocaleString()}</td>
                    <td className="px-4 py-2.5">
                      {log.details && Object.keys(log.details).length > 0 && (
                        <button onClick={() => setExpanded(expanded === log._id ? null : log._id)} aria-expanded={expanded === log._id} className="flex items-center gap-1 text-xs text-accent-teal">
                          {expanded === log._id ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                          {expanded === log._id ? 'Hide' : 'View'}
                        </button>
                      )}
                    </td>
                  </tr>
                  {expanded === log._id && (
                    <tr className="border-b border-border-light">
                      <td colSpan={5} className="px-4 py-3 bg-input-bg border-l-4 border-accent-teal">
                        <pre className="text-xs text-text-dark whitespace-pre-wrap break-all font-mono">{JSON.stringify(log.details, null, 2)}</pre>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {data && (
        <div className="flex items-center justify-between text-xs text-text-medium px-1">
          <span>{data.total} entries</span>
          <div className="flex items-center gap-2">
            <button onClick={() => setPage(page - 1)} disabled={page <= 1} className="px-3 py-1 border border-border-light rounded disabled:opacity-40">Previous</button>
            Page {page} of {data.pages}
            <button onClick={() => setPage(page + 1)} disabled={page >= data.pages} className="px-3 py-1 border border-border-light rounded disabled:opacity-40">Next</button>
          </div>
        </div>
      )}
    </div>
  );
}
