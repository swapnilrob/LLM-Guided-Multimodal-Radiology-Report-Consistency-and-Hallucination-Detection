import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { resetPassword } from '../api/authApi';
import { useAuth } from '../context/AuthContext';

const input =
  'w-full bg-input-bg border border-border-light rounded px-3 py-2.5 text-text-dark text-sm focus:border-border-focus focus:outline-none';

/** F33 — opened from the link of a password reset. */
export default function ResetPasswordPage() {
  const { token } = useParams();
  const navigate = useNavigate();
  const { logout } = useAuth();
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (password.length < 8) return setError('Use at least 8 characters.');
    if (password !== repeat) return setError('The two passwords are not the same.');
    setBusy(true);
    setError('');
    try {
      const data = await resetPassword(token, password);
      await logout({ skipServer: true });
      return navigate('/login', { replace: true, state: { notice: data.message } });
    } catch (err) {
      setError(err.response?.data?.message || 'The password could not be saved. Please try again.');
      return setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-page flex items-center justify-center px-4">
      <form onSubmit={submit} className="bg-panel w-full max-w-md rounded border border-border-light p-8 space-y-4">
        <div className="flex flex-col items-center mb-4">
          <div className="w-12 h-12 bg-chrome-dark rounded flex items-center justify-center mb-3">
            <ShieldCheck className="w-6 h-6 text-white" />
          </div>
          <h1 className="text-xl font-bold text-text-dark">Set a new password</h1>
        </div>
        {error && <p role="alert" className="p-3 bg-red-50 border border-red-200 rounded text-status-hallucinated text-sm">{error}</p>}
        <div>
          <label htmlFor="new-password" className="block text-sm font-medium text-text-dark mb-1">New password</label>
          <input id="new-password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className={input} />
        </div>
        <div>
          <label htmlFor="repeat-password" className="block text-sm font-medium text-text-dark mb-1">Repeat it</label>
          <input id="repeat-password" type="password" autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} className={input} />
        </div>
        <button type="submit" disabled={busy} className="w-full bg-chrome-section text-white py-3 rounded font-semibold text-sm uppercase tracking-wider hover:bg-chrome-section-alt disabled:opacity-50">
          {busy ? 'Saving...' : 'Save password'}
        </button>
      </form>
    </div>
  );
}
