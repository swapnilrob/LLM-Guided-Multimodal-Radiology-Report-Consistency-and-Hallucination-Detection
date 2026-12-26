import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { getAllUsers, getTeamQuotas, updateRoleQuota, updateTeamQuota, updateUserQuota } from '../../api/adminApi';

const MB = 1024 * 1024;
const ROLES = ['general_user', 'clinician', 'admin'];
const field = 'px-2 py-1 text-sm border border-border-light rounded bg-input-bg text-text-dark placeholder:text-text-light focus:outline-none focus:border-border-focus';
const button = 'px-3 py-1.5 text-xs font-semibold uppercase tracking-wide bg-chrome-section text-white rounded hover:bg-chrome-section-alt disabled:opacity-40';
const thisMonth = () => new Date().toISOString().slice(0, 7);
const usedAnalyses = (u) => (u.analysisUsage?.month === thisMonth() ? u.analysisUsage.count : 0);

function Bar({ used, limit }) {
  const percent = Math.min(100, (used / limit) * 100) || 0;
  const color = percent >= 95 ? 'bg-status-hallucinated' : percent >= 80 ? 'bg-status-mismatch' : 'bg-status-verified';
  return (
    <div className="w-32 bg-border-light rounded-full h-1.5 mt-1"><div className={`h-1.5 rounded-full ${color}`} style={{ width: `${percent}%` }} /></div>
  );
}

// '' → null (no limit); undefined → not a valid number
const parseLimit = (text) => {
  if (String(text).trim() === '') return null;
  const n = Number(text);
  return Number.isInteger(n) && n >= 1 ? n : undefined;
};

function UserRow({ user, onSave }) {
  const [quota, setQuota] = useState(String(user.storageQuotaLimit || 500));
  const [monthly, setMonthly] = useState(user.monthlyAnalysisLimit ? String(user.monthlyAnalysisLimit) : '');
  const changed = quota !== String(user.storageQuotaLimit || 500) || monthly !== (user.monthlyAnalysisLimit ? String(user.monthlyAnalysisLimit) : '');
  const used = usedAnalyses(user);
  return (
    <tr className="border-b border-border-light last:border-b-0 hover:bg-row-hover">
      <td className="px-4 py-2.5">
        <div className="font-medium text-text-dark">{user.fullName}</div>
        <div className="text-xs text-text-medium">{user.email}</div>
      </td>
      <td className="px-4 py-2.5 text-xs font-mono text-text-medium">
        {((user.storageQuotaUsed || 0) / MB).toFixed(1)} MB
        <Bar used={user.storageQuotaUsed || 0} limit={(user.storageQuotaLimit || 500) * MB} />
      </td>
      <td className="px-4 py-2.5"><input type="number" min="1" max="100000" aria-label={`Storage of ${user.fullName} in MB`} value={quota} onChange={(e) => setQuota(e.target.value)} className={`${field} w-24`} /></td>
      <td className="px-4 py-2.5 text-xs font-mono text-text-medium">
        {used}
        {user.monthlyAnalysisLimit && <Bar used={used} limit={user.monthlyAnalysisLimit} />}
      </td>
      <td className="px-4 py-2.5"><input type="number" min="1" max="100000" placeholder="default" aria-label={`Analyses per month of ${user.fullName}`} value={monthly} onChange={(e) => setMonthly(e.target.value)} className={`${field} w-24`} /></td>
      <td className="px-4 py-2.5"><button disabled={!changed} onClick={() => onSave(user, quota, monthly)} className={button}>Save</button></td>
    </tr>
  );
}

function TeamRow({ team, onSave }) {
  const [quota, setQuota] = useState(String(team.quotaMB));
  return (
    <tr className="border-b border-border-light last:border-b-0">
      <td className="px-4 py-2.5 text-text-dark">{team.name}<span className="text-xs text-text-medium"> · {team.members} members</span></td>
      <td className="px-4 py-2.5 text-xs font-mono text-text-medium">{(team.usedBytes / MB).toFixed(1)} MB<Bar used={team.usedBytes} limit={team.quotaMB * MB} /></td>
      <td className="px-4 py-2.5"><input type="number" min="1" max="100000" aria-label={`Shared storage of ${team.name} in MB`} value={quota} onChange={(e) => setQuota(e.target.value)} className={`${field} w-24`} /></td>
      <td className="px-4 py-2.5"><button disabled={quota === String(team.quotaMB)} onClick={() => onSave(team, quota)} className={button}>Save</button></td>
    </tr>
  );
}

/** F36 / F42 — storage and monthly analyses, for users, whole roles and teams. */
export default function QuotaManagement() {
  const [users, setUsers] = useState(null);
  const [teams, setTeams] = useState([]);
  const [group, setGroup] = useState({ role: 'general_user', quota: '', monthly: '', noLimit: false });
  const [message, setMessage] = useState(null);

  const load = useCallback(async () => {
    try {
      const [u, t] = await Promise.all([getAllUsers(), getTeamQuotas()]);
      setUsers(u.data.data ?? []);
      setTeams(t.data.data ?? []);
    } catch {
      setMessage({ text: 'Could not load the quotas.', error: true });
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const run = async (action) => {
    setMessage(null);
    try {
      setMessage({ text: await action() });
      await load();
    } catch (err) {
      setMessage({ text: err.response?.data?.message || err.message || 'The change could not be saved.', error: true });
    }
  };
  const required = (text) => {
    const n = parseLimit(text);
    if (!n) throw new Error('Enter a whole number of 1 or more.');
    return n;
  };
  const optional = (text) => {
    const n = parseLimit(text);
    if (n === undefined) throw new Error('Enter a whole number of 1 or more, or leave it empty.');
    return n;
  };

  const saveUser = (user, quota, monthly) =>
    run(async () => {
      await updateUserQuota(user._id, { quotaMB: required(quota), monthlyAnalyses: optional(monthly) });
      return `Limits of ${user.fullName} saved.`;
    });
  const saveTeam = (team, quota) =>
    run(async () => {
      await updateTeamQuota(team._id, required(quota));
      return `Shared storage of ${team.name} saved.`;
    });
  const saveGroup = (e) => {
    e.preventDefault();
    if (!window.confirm(`Change the limits of every ${group.role.replace('_', ' ')}?`)) return;
    run(async () => {
      const changes = {};
      if (group.quota) changes.quotaMB = required(group.quota);
      if (group.noLimit) changes.monthlyAnalyses = null;
      else if (group.monthly) changes.monthlyAnalyses = required(group.monthly);
      const res = await updateRoleQuota(group.role, changes);
      return `Limits saved for ${res.data.users} users.`;
    });
  };

  const head = (titles) => (
    <thead><tr className="border-b border-border-light text-left text-xs text-text-medium uppercase tracking-wide">
      {titles.map((t) => <th key={t} className="px-4 py-3 font-semibold">{t}</th>)}
    </tr></thead>
  );

  return (
    <div className="space-y-3">
      <div className="bg-chrome-section px-4 py-2 flex items-center justify-between">
        <h2 className="text-white text-xs font-semibold uppercase tracking-wide">F36 — Storage & Quota Management</h2>
        <button onClick={load} className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide bg-white text-chrome-section px-3 py-1"><RefreshCw className="w-3 h-3" /> Refresh</button>
      </div>
      {message && <p role="status" className={`px-4 py-2 border text-sm text-text-dark bg-panel ${message.error ? 'border-status-hallucinated' : 'border-accent-teal'}`}>{message.text}</p>}

      <form onSubmit={saveGroup} className="bg-panel border border-border-light p-3 flex flex-wrap items-center gap-3 text-sm text-text-dark">
        For every
        <select aria-label="Role" value={group.role} onChange={(e) => setGroup({ ...group, role: e.target.value })} className={field}>
          {ROLES.map((r) => <option key={r} value={r}>{r.replace('_', ' ')}</option>)}
        </select>
        <label>storage <input type="number" min="1" placeholder="no change" value={group.quota} onChange={(e) => setGroup({ ...group, quota: e.target.value })} className={`${field} w-28`} /> MB</label>
        <label>analyses per month <input type="number" min="1" placeholder="no change" disabled={group.noLimit} value={group.monthly} onChange={(e) => setGroup({ ...group, monthly: e.target.value })} className={`${field} w-28`} /></label>
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={group.noLimit} onChange={(e) => setGroup({ ...group, noLimit: e.target.checked })} />use the default</label>
        <button type="submit" disabled={!group.quota && !group.monthly && !group.noLimit} className={button}>Apply</button>
      </form>

      <div className="bg-panel border border-border-light overflow-x-auto">
        {!users ? <p className="p-8 text-center text-text-medium text-sm">Loading users...</p> : (
          <table className="w-full text-sm">
            {head(['User', 'Storage used', 'Storage limit (MB)', 'Analyses this month', 'Limit per month', ''])}
            <tbody>{users.map((u) => <UserRow key={`${u._id}-${u.storageQuotaLimit}-${u.monthlyAnalysisLimit}`} user={u} onSave={saveUser} />)}</tbody>
          </table>
        )}
      </div>

      {teams.length > 0 && (
        <div className="bg-panel border border-border-light overflow-x-auto">
          <table className="w-full text-sm">
            {head(['Team', 'Shared storage used', 'Limit (MB)', ''])}
            <tbody>{teams.map((t) => <TeamRow key={`${t._id}-${t.quotaMB}`} team={t} onSave={saveTeam} />)}</tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-text-medium px-1">An empty monthly limit uses the server default (DEFAULT_MONTHLY_ANALYSES); without one there is no limit. Users get a warning at 80% and 95%.</p>
    </div>
  );
}
