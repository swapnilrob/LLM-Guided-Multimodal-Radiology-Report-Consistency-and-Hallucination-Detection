import { useCallback, useEffect, useState } from 'react';
import { Copy, Download, KeyRound, ListTree, Search, Trash2, UserCheck, UserX } from 'lucide-react';
import Modal from '../../components/common/Modal';
import { useAuth } from '../../context/AuthContext';
import {
  bulkUserAction, deleteUser, getAllUsers, getUserActivity, resetUserPassword, suspendUser, updateUserRole,
} from '../../api/adminApi';
import { downloadCsv } from '../../utils/download';

const ROLES = ['general_user', 'clinician', 'admin'];
const field = 'text-sm border border-border-light rounded bg-input-bg px-3 py-2 text-text-dark placeholder:text-text-light focus:outline-none focus:border-border-focus';
const isSuspended = (user) => user.accountStatus === 'suspended';
const DELETE_WARNING = 'This also deletes all their analyses, X-rays and comments, and cannot be undone.';

function StatusBadge({ suspended }) {
  return (
    <span className={`px-2 py-0.5 text-xs font-semibold rounded uppercase text-white ${suspended ? 'bg-status-hallucinated' : 'bg-status-verified'}`}>
      {suspended ? 'Suspended' : 'Active'}
    </span>
  );
}

function ActivityDialog({ user, onClose }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    getUserActivity(user._id).then((res) => setData(res.data)).catch(() => setError('The activity could not be loaded.'));
  }, [user._id]);
  return (
    <Modal title={`Activity of ${user.fullName}`} onClose={onClose} width="max-w-2xl">
      <div className="p-4 text-sm text-text-dark">
        {error || (!data && 'Loading...')}
        {data && (
          <>
            <p className="mb-2 text-text-medium">
              {data.analyses} analyses · last sign-in {user.lastLogin ? new Date(user.lastLogin).toLocaleString() : 'never'}
            </p>
            <ul className="divide-y divide-border-light">
              {data.activity.map((a) => (
                <li key={a._id} className="flex justify-between gap-4 py-1.5">
                  <span className="first-letter:uppercase">{a.actionType.replace(/_/g, ' ')}</span>
                  <span className="text-xs text-text-medium whitespace-nowrap">{a.ipAddress} · {new Date(a.createdAt).toLocaleString()}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </Modal>
  );
}

/** F33 — users: search, roles, suspend, delete, password reset, activity, bulk actions. */
export default function UserManagement() {
  const { user: me } = useAuth();
  const [users, setUsers] = useState(null);
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');
  const [selected, setSelected] = useState([]);
  const [activityOf, setActivityOf] = useState(null);
  const [resetLink, setResetLink] = useState(null); // { user, link }
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null); // { text, error }

  const load = useCallback(async () => {
    try {
      const res = await getAllUsers(role ? { role } : undefined);
      setUsers(res.data.data ?? []);
      setSelected([]);
    } catch {
      setMessage({ text: 'Could not load users.', error: true });
    }
  }, [role]);
  useEffect(() => {
    load();
  }, [load]);

  const run = async (action, fallback) => {
    setBusy(true);
    setMessage(null);
    try {
      const text = await action();
      if (text) setMessage({ text });
    } catch (err) {
      setMessage({ text: err.response?.data?.message || fallback, error: true });
    } finally {
      setBusy(false);
    }
  };
  const patch = (id, changes) => setUsers((prev) => prev.map((u) => (u._id === id ? { ...u, ...changes } : u)));

  const handleRole = (user, newRole) =>
    run(async () => {
      await updateUserRole(user._id, newRole);
      patch(user._id, { role: newRole });
      return 'Role updated.';
    }, 'Failed to update the role.');

  const handleSuspend = (user) => {
    if (!window.confirm(isSuspended(user) ? 'Reactivate this user?' : 'Suspend this user? They will be signed out everywhere.')) return;
    run(async () => {
      const res = await suspendUser(user._id);
      const { accountStatus } = res.data.data;
      patch(user._id, { accountStatus });
      return accountStatus === 'suspended' ? 'User suspended.' : 'User reactivated.';
    }, 'Failed to update suspension.');
  };

  const handleDelete = (user) => {
    if (!window.confirm(`Delete ${user.fullName}? ${DELETE_WARNING}`)) return;
    run(async () => {
      await deleteUser(user._id);
      setUsers((prev) => prev.filter((u) => u._id !== user._id));
      setSelected((prev) => prev.filter((id) => id !== user._id));
      return 'User deleted.';
    }, 'Failed to delete the user.');
  };

  const handleReset = (user) => {
    if (!window.confirm(`Create a password reset link for ${user.fullName}?`)) return;
    run(async () => {
      const res = await resetUserPassword(user._id);
      if (res.data.emailed) return `A link was sent to ${user.email}. It works for one hour.`;
      setResetLink({ user, link: res.data.link });
      return null;
    }, 'The reset could not be started.');
  };

  const handleBulk = (action) => {
    const n = `${selected.length} user${selected.length === 1 ? '' : 's'}`;
    const question = {
      suspend: `Suspend ${n}? They will be signed out everywhere.`,
      activate: `Reactivate ${n}?`,
      delete: `Delete ${n}? ${DELETE_WARNING}`,
    }[action];
    if (!window.confirm(question)) return;
    run(async () => {
      const res = await bulkUserAction(selected, action);
      await load();
      return `${res.data.changed} changed${res.data.skipped ? `, ${res.data.skipped} unchanged` : ''}.`;
    }, 'The action failed.');
  };

  const term = search.trim().toLowerCase();
  const shown = (users || []).filter((u) => !term || u.fullName?.toLowerCase().includes(term) || u.email?.toLowerCase().includes(term));
  const selectable = shown.filter((u) => u._id !== me?._id);
  const allSelected = selectable.length > 0 && selectable.every((u) => selected.includes(u._id));
  const toggle = (id) => setSelected((prev) => (prev.includes(id) ? prev.filter((s) => s !== id) : [...prev, id]));

  const exportUsers = () =>
    downloadCsv(`users-${new Date().toISOString().slice(0, 10)}.csv`, [
      ['Name', 'Email', 'Role', 'Status', 'Two-factor', 'Joined', 'Last sign-in'],
      ...shown.map((u) => [u.fullName, u.email, u.role, u.accountStatus, u.twoFactorEnabled ? 'on' : 'off', u.createdAt, u.lastLogin || '']),
    ]);

  const icon = 'p-1.5 text-text-medium hover:text-accent-teal transition-colors disabled:opacity-30';
  const bulk = 'px-3 py-1.5 text-xs font-semibold border border-border-light rounded text-text-dark hover:bg-row-hover disabled:opacity-50';

  return (
    <div className="space-y-3">
      <div className="bg-chrome-section px-4 py-2">
        <h2 className="text-white text-xs font-semibold uppercase tracking-wide">F33 — User Management</h2>
      </div>

      <div className="bg-panel border border-border-light p-3 flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-text-light" />
          <input type="search" aria-label="Search users" placeholder="Search by name or email..." value={search} onChange={(e) => setSearch(e.target.value)} className={`${field} w-full pl-9`} />
        </div>
        <select aria-label="Role" value={role} onChange={(e) => setRole(e.target.value)} className={field}>
          <option value="">All roles</option>
          {ROLES.map((r) => <option key={r} value={r}>{r.replace('_', ' ')}</option>)}
        </select>
        <button onClick={exportUsers} disabled={shown.length === 0} className={`${bulk} ml-auto flex items-center gap-1.5`}><Download className="w-3.5 h-3.5" />Export list</button>
      </div>

      {selected.length > 0 && (
        <div className="bg-row-selected border border-accent-teal px-4 py-2 flex flex-wrap items-center gap-2 text-sm text-text-dark">
          {selected.length} selected
          <button onClick={() => handleBulk('suspend')} disabled={busy} className={`${bulk} bg-panel`}>Suspend</button>
          <button onClick={() => handleBulk('activate')} disabled={busy} className={`${bulk} bg-panel`}>Reactivate</button>
          <button onClick={() => handleBulk('delete')} disabled={busy} className={`${bulk} bg-panel text-status-hallucinated`}>Delete</button>
        </div>
      )}

      {message && (
        <p role="status" className={`px-4 py-2 border text-sm text-text-dark bg-panel ${message.error ? 'border-status-hallucinated' : 'border-accent-teal'}`}>{message.text}</p>
      )}

      <div className="bg-panel border border-border-light overflow-x-auto">
        {!users ? (
          <p className="p-8 text-center text-text-medium text-sm">Loading users...</p>
        ) : shown.length === 0 ? (
          <p className="p-8 text-center text-text-medium text-sm">No users found.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border-light text-left text-xs text-text-medium uppercase tracking-wide">
                <th className="pl-4 py-3 w-8">
                  <input type="checkbox" aria-label="Select all" checked={allSelected} onChange={() => setSelected(allSelected ? [] : selectable.map((u) => u._id))} />
                </th>
                {['Name', 'Email', 'Role', 'Status', 'Joined', 'Actions'].map((h) => <th key={h} className="px-4 py-3 font-semibold">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {shown.map((u) => {
                const self = u._id === me?._id;
                return (
                  <tr key={u._id} className="border-b border-border-light last:border-b-0 hover:bg-row-hover">
                    <td className="pl-4"><input type="checkbox" aria-label={`Select ${u.fullName}`} disabled={self} checked={selected.includes(u._id)} onChange={() => toggle(u._id)} /></td>
                    <td className="px-4 py-2.5 font-medium text-text-dark">{u.fullName}{self && <span className="text-xs font-normal text-text-medium"> (you)</span>}</td>
                    <td className="px-4 py-2.5 text-text-medium">{u.email}</td>
                    <td className="px-4 py-2.5">
                      <select aria-label={`Role of ${u.fullName}`} value={u.role} disabled={self} onChange={(e) => handleRole(u, e.target.value)} className="text-xs border border-border-light rounded bg-input-bg px-2 py-1 text-text-dark">
                        {ROLES.map((r) => <option key={r} value={r}>{r.replace('_', ' ')}</option>)}
                      </select>
                    </td>
                    <td className="px-4 py-2.5"><StatusBadge suspended={isSuspended(u)} /></td>
                    <td className="px-4 py-2.5 text-text-medium text-xs whitespace-nowrap">{u.createdAt ? new Date(u.createdAt).toLocaleDateString() : '—'}</td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center">
                        <button onClick={() => setActivityOf(u)} title="Activity" aria-label={`Activity of ${u.fullName}`} className={icon}><ListTree className="w-4 h-4" /></button>
                        <button onClick={() => handleReset(u)} disabled={busy} title="Reset password" aria-label={`Reset password of ${u.fullName}`} className={icon}><KeyRound className="w-4 h-4" /></button>
                        <button onClick={() => handleSuspend(u)} disabled={self || busy} title={isSuspended(u) ? 'Reactivate user' : 'Suspend user'} aria-label={`${isSuspended(u) ? 'Reactivate' : 'Suspend'} ${u.fullName}`} className={icon}>
                          {isSuspended(u) ? <UserCheck className="w-4 h-4" /> : <UserX className="w-4 h-4" />}
                        </button>
                        <button onClick={() => handleDelete(u)} disabled={self || busy} title="Delete user" aria-label={`Delete ${u.fullName}`} className={`${icon} hover:text-status-hallucinated`}><Trash2 className="w-4 h-4" /></button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      {users && <p className="text-xs text-text-medium px-1">Showing {shown.length} of {users.length} users</p>}

      {activityOf && <ActivityDialog user={activityOf} onClose={() => setActivityOf(null)} />}
      {resetLink && (
        <Modal title="Password reset link" onClose={() => setResetLink(null)}>
          <div className="p-4 space-y-3">
            <p className="text-sm text-text-dark">
              No email was sent. Give this link to {resetLink.user.fullName} yourself. It works once, for one hour. Anyone who has it can set the password.
            </p>
            <div className="flex gap-2">
              <input readOnly aria-label="Reset link" value={resetLink.link} onFocus={(e) => e.target.select()} className={`${field} flex-1 min-w-0 font-mono text-xs`} />
              <button onClick={() => navigator.clipboard.writeText(resetLink.link).catch(() => {})} className="px-3 py-2 text-xs font-semibold bg-accent-teal text-white rounded flex items-center gap-1"><Copy className="w-3.5 h-3.5" />Copy</button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
