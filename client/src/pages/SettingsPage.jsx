import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Mail,
  Shield,
  LogOut,
  Key,
  Eye,
  EyeOff,
  Check,
  AlertCircle,
  Monitor,
  HardDrive,
  Loader2,
  Smartphone,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { changePassword, setupTwoFactor, confirmTwoFactor, disableTwoFactor } from '../api/authApi';
import { getMySessions, revokeSession, revokeAllSessions } from '../api/sessionApi';
import Layout from '../components/layout/Layout';
import SectionHeader from '../components/common/SectionHeader';
import DataRetentionPanel from '../components/settings/DataRetentionPanel';

const inputClass =
  'w-full bg-input-bg border border-border-light rounded px-3 py-2.5 text-sm text-text-dark placeholder:text-text-light ' +
  'focus:border-border-focus focus:ring-1 focus:ring-border-focus focus:outline-none transition-colors';

// Short, readable device name from a browser user-agent string
const describeDevice = (ua = '') => {
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome'
    : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : null;
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS'
    : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : null;
  if (browser || os) return [browser, os].filter(Boolean).join(' on ');
  return ua ? ua.slice(0, 60) : 'Unknown device';
};

function Message({ type, children }) {
  if (!children) return null;
  const ok = type === 'success';
  return (
    <div
      className={`mb-4 p-3 rounded text-sm flex items-center gap-2 border ${
        ok ? 'bg-green-50 border-green-200 text-status-verified' : 'bg-red-50 border-red-200 text-status-hallucinated'
      }`}
    >
      {ok ? <Check className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
      {children}
    </div>
  );
}

export default function SettingsPage() {
  const { user, logout, refreshUser, updateUser } = useAuth();
  const navigate = useNavigate();

  // ── Change password state (C2) ──
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [passwordSuccess, setPasswordSuccess] = useState('');
  const [passwordLoading, setPasswordLoading] = useState(false);

  // ── Two-factor state (M4) ──
  const [twoFaSetup, setTwoFaSetup] = useState(null); // { qrCode, secret }
  const [twoFaCode, setTwoFaCode] = useState('');
  const [twoFaPassword, setTwoFaPassword] = useState('');
  const [showDisable2fa, setShowDisable2fa] = useState(false);
  const [twoFaLoading, setTwoFaLoading] = useState(false);
  const [twoFaError, setTwoFaError] = useState('');
  const [twoFaSuccess, setTwoFaSuccess] = useState('');

  // ── Sessions state (M8 / H8) ──
  const [sessions, setSessions] = useState([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [sessionsError, setSessionsError] = useState('');

  const loadSessions = useCallback(async () => {
    setSessionsLoading(true);
    try {
      const data = await getMySessions();
      setSessions(data.sessions || []);
      setSessionsError('');
    } catch {
      setSessionsError('Could not load your active sessions.');
    } finally {
      setSessionsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSessions();
    // Get fresh profile data (2FA status, storage usage)
    refreshUser().catch(() => {});
  }, [loadSessions, refreshUser]);

  // ── Handle password change (C2) ──
  const handlePasswordChange = async (e) => {
    e.preventDefault();
    setPasswordError('');
    setPasswordSuccess('');

    if (!currentPassword || !newPassword || !confirmNewPassword) {
      setPasswordError('All fields are required.');
      return;
    }
    if (newPassword.length < 8) {
      setPasswordError('New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPasswordError('New passwords do not match.');
      return;
    }
    if (currentPassword === newPassword) {
      setPasswordError('New password must be different from current password.');
      return;
    }

    setPasswordLoading(true);
    try {
      const data = await changePassword(currentPassword, newPassword);
      setPasswordSuccess(data.message || 'Password changed successfully.');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      loadSessions(); // other devices were signed out
    } catch (err) {
      setPasswordError(err.response?.data?.message || 'Failed to change password. Please try again.');
    } finally {
      setPasswordLoading(false);
    }
  };

  // ── Two-factor handlers (M4) ──
  const startTwoFactorSetup = async () => {
    setTwoFaError('');
    setTwoFaSuccess('');
    setTwoFaLoading(true);
    try {
      const data = await setupTwoFactor();
      setTwoFaSetup({ qrCode: data.qrCode, secret: data.secret });
      setTwoFaCode('');
    } catch (err) {
      setTwoFaError(err.response?.data?.message || 'Could not start two-factor setup.');
    } finally {
      setTwoFaLoading(false);
    }
  };

  const confirmTwoFactorSetup = async (e) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(twoFaCode.trim())) {
      setTwoFaError('Enter the 6-digit code from your authenticator app.');
      return;
    }
    setTwoFaError('');
    setTwoFaLoading(true);
    try {
      await confirmTwoFactor(twoFaCode.trim());
      setTwoFaSetup(null);
      setTwoFaCode('');
      updateUser({ twoFactorEnabled: true });
      setTwoFaSuccess('Two-factor authentication is now enabled. You will be asked for a code when you sign in.');
    } catch (err) {
      setTwoFaError(err.response?.data?.message || 'Invalid code. Please try again.');
    } finally {
      setTwoFaLoading(false);
    }
  };

  const handleDisableTwoFactor = async (e) => {
    e.preventDefault();
    if (!twoFaPassword) {
      setTwoFaError('Enter your current password to turn off two-factor authentication.');
      return;
    }
    setTwoFaError('');
    setTwoFaLoading(true);
    try {
      await disableTwoFactor(twoFaPassword);
      setTwoFaPassword('');
      setShowDisable2fa(false);
      updateUser({ twoFactorEnabled: false });
      setTwoFaSuccess('Two-factor authentication has been turned off.');
    } catch (err) {
      setTwoFaError(err.response?.data?.message || 'Could not turn off two-factor authentication.');
    } finally {
      setTwoFaLoading(false);
    }
  };

  // ── Sign out (this device) ──
  const handleSignOut = async () => {
    await logout();
    navigate('/login');
  };

  // ── Sign out one other device ──
  const handleRevokeSession = async (session) => {
    if (session.current) {
      handleSignOut();
      return;
    }
    try {
      await revokeSession(session._id);
      setSessions((prev) => prev.filter((s) => s._id !== session._id));
    } catch (err) {
      setSessionsError(err.response?.data?.message || 'Could not sign out that device.');
    }
  };

  // ── H8: sign out of all devices ──
  const handleSignOutAll = async () => {
    if (!window.confirm('This will sign you out of all devices, including this one. Continue?')) return;
    try {
      await revokeAllSessions();
    } catch (err) {
      console.error('Revoke-all error:', err);
    }
    await logout({ skipServer: true });
    navigate('/login');
  };

  const usedMB = (user?.storageQuotaUsed || 0) / (1024 * 1024);
  const limitMB = user?.storageQuotaLimit || 500;
  const usedPct = Math.min((usedMB / limitMB) * 100, 100);

  return (
    <Layout>
      <div className="max-w-3xl mx-auto space-y-4">
        {/* ── Page Header ── */}
        <div>
          <h1 className="text-xl font-bold text-text-dark">Settings</h1>
          <p className="text-sm text-text-medium mt-0.5">
            Manage your profile, security, and preferences
          </p>
        </div>

        {/* SECTION 1: PROFILE INFO */}
        <div className="bg-panel rounded border border-border-light overflow-hidden">
          <SectionHeader number="1" title="PROFILE INFORMATION" />

          <div className="p-4 space-y-4">
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 bg-chrome-dark rounded-full flex items-center justify-center shrink-0">
                <span className="text-white font-bold text-lg">
                  {user?.fullName?.charAt(0)?.toUpperCase() || 'U'}
                </span>
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-text-dark">{user?.fullName || 'Unknown User'}</p>
                <p className="text-xs text-text-medium">
                  {user?.role === 'admin' ? 'Administrator' : user?.role === 'clinician' ? 'Clinician' : 'General User'}
                </p>
              </div>
            </div>

            <div className="space-y-3 pt-2 border-t border-border-light">
              <div className="flex items-center gap-3">
                <Mail className="w-4 h-4 text-text-light shrink-0" />
                <div>
                  <p className="text-xs text-text-medium">Email Address</p>
                  <p className="text-sm text-text-dark">{user?.email || '—'}</p>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <Shield className="w-4 h-4 text-text-light shrink-0" />
                <div>
                  <p className="text-xs text-text-medium">Account Role</p>
                  <p className="text-sm text-text-dark capitalize">{(user?.role || 'general_user').replace('_', ' ')}</p>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <Monitor className="w-4 h-4 text-text-light shrink-0" />
                <div>
                  <p className="text-xs text-text-medium">Member Since</p>
                  <p className="text-sm text-text-dark">
                    {user?.createdAt
                      ? new Date(user.createdAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
                      : '—'}
                  </p>
                </div>
              </div>

              {/* H3 — storage usage */}
              <div className="flex items-start gap-3">
                <HardDrive className="w-4 h-4 text-text-light shrink-0 mt-0.5" />
                <div className="flex-1 max-w-sm">
                  <p className="text-xs text-text-medium">Storage Used</p>
                  <p className="text-sm text-text-dark">
                    <span className="font-mono">{usedMB.toFixed(1)}</span> MB of <span className="font-mono">{limitMB}</span> MB
                  </p>
                  <div className="w-full bg-border-light rounded-full h-1.5 mt-1">
                    <div
                      className={`h-1.5 rounded-full ${usedPct >= 95 ? 'bg-status-hallucinated' : usedPct >= 80 ? 'bg-status-mismatch' : 'bg-status-verified'}`}
                      style={{ width: `${usedPct}%` }}
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* SECTION 2: CHANGE PASSWORD */}
        <div className="bg-panel rounded border border-border-light overflow-hidden">
          <SectionHeader number="2" title="CHANGE PASSWORD" />

          <div className="p-4">
            <Message type="success">{passwordSuccess}</Message>
            <Message type="error">{passwordError}</Message>

            <form onSubmit={handlePasswordChange} className="space-y-3">
              <div>
                <label className="block text-sm font-medium text-text-dark mb-1">Current Password</label>
                <div className="relative">
                  <input
                    type={showPasswords ? 'text' : 'password'}
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="Enter current password"
                    autoComplete="current-password"
                    className={`${inputClass} pr-10`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPasswords(!showPasswords)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-text-light hover:text-text-medium transition-colors"
                  >
                    {showPasswords ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-text-dark mb-1">New Password</label>
                <input
                  type={showPasswords ? 'text' : 'password'}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Minimum 8 characters"
                  autoComplete="new-password"
                  className={inputClass}
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-text-dark mb-1">Confirm New Password</label>
                <input
                  type={showPasswords ? 'text' : 'password'}
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                  placeholder="Re-enter new password"
                  autoComplete="new-password"
                  className={inputClass}
                />
              </div>

              <p className="text-xs text-text-light">Changing your password signs out all your other devices.</p>

              <button
                type="submit"
                disabled={passwordLoading}
                className="bg-chrome-section text-white px-5 py-2.5 rounded text-sm font-semibold uppercase tracking-wider
                           hover:bg-chrome-section-alt transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {passwordLoading ? 'Updating...' : 'Update Password'}
              </button>
            </form>
          </div>
        </div>

        {/* SECTION 3: TWO-FACTOR AUTHENTICATION (M4) */}
        <div className="bg-panel rounded border border-border-light overflow-hidden">
          <SectionHeader number="3" title="TWO-FACTOR AUTHENTICATION" />

          <div className="p-4">
            <Message type="success">{twoFaSuccess}</Message>
            <Message type="error">{twoFaError}</Message>

            <div className="flex items-center gap-3 mb-3">
              <Key className="w-4 h-4 text-text-light shrink-0" />
              <p className="text-sm text-text-dark">
                Status:{' '}
                {user?.twoFactorEnabled ? (
                  <span className="inline-flex items-center gap-1 font-semibold text-status-verified">
                    <Check className="w-3.5 h-3.5" /> Enabled
                  </span>
                ) : (
                  <span className="font-semibold text-text-medium">Not enabled</span>
                )}
              </p>
            </div>

            {/* Not enabled — setup flow */}
            {!user?.twoFactorEnabled && !twoFaSetup && (
              <div className="space-y-2">
                <p className="text-sm text-text-medium">
                  Add a second step to sign-in using an authenticator app (Google Authenticator, Microsoft Authenticator, Authy).
                </p>
                <button
                  onClick={startTwoFactorSetup}
                  disabled={twoFaLoading}
                  className="flex items-center gap-2 bg-chrome-section text-white px-5 py-2.5 rounded text-sm font-semibold uppercase tracking-wider
                             hover:bg-chrome-section-alt transition-colors disabled:opacity-50"
                >
                  {twoFaLoading && <Loader2 className="w-4 h-4 animate-spin" />}
                  Enable Two-Factor
                </button>
              </div>
            )}

            {!user?.twoFactorEnabled && twoFaSetup && (
              <form onSubmit={confirmTwoFactorSetup} className="space-y-3">
                <p className="text-sm text-text-dark">
                  1. Scan this QR code with your authenticator app.
                </p>
                <img
                  src={twoFaSetup.qrCode}
                  alt="QR code for your authenticator app"
                  className="w-44 h-44 border border-border-light rounded-sm bg-white"
                />
                <p className="text-xs text-text-medium">
                  Can't scan it? Enter this key manually:{' '}
                  <span className="font-mono text-text-dark break-all">{twoFaSetup.secret}</span>
                </p>
                <p className="text-sm text-text-dark">2. Enter the 6-digit code the app shows.</p>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={twoFaCode}
                    onChange={(e) => setTwoFaCode(e.target.value.replace(/\D/g, ''))}
                    placeholder="123456"
                    className={`${inputClass} w-32 font-mono tracking-widest`}
                  />
                  <button
                    type="submit"
                    disabled={twoFaLoading || twoFaCode.length !== 6}
                    className="flex items-center gap-2 bg-chrome-section text-white px-5 py-2.5 rounded text-sm font-semibold uppercase tracking-wider
                               hover:bg-chrome-section-alt transition-colors disabled:opacity-50"
                  >
                    {twoFaLoading && <Loader2 className="w-4 h-4 animate-spin" />}
                    Verify & Enable
                  </button>
                  <button
                    type="button"
                    onClick={() => { setTwoFaSetup(null); setTwoFaError(''); }}
                    className="px-4 py-2.5 text-sm font-semibold uppercase tracking-wider text-text-medium border border-border-light rounded hover:bg-row-hover"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}

            {/* Enabled — disable flow */}
            {user?.twoFactorEnabled && !showDisable2fa && (
              <button
                onClick={() => { setShowDisable2fa(true); setTwoFaSuccess(''); setTwoFaError(''); }}
                className="px-4 py-2.5 bg-panel text-status-hallucinated rounded text-sm font-semibold uppercase tracking-wider border-2 border-status-hallucinated hover:bg-red-50 transition-colors"
              >
                Turn Off Two-Factor
              </button>
            )}
            {user?.twoFactorEnabled && showDisable2fa && (
              <form onSubmit={handleDisableTwoFactor} className="flex flex-wrap items-center gap-2">
                <input
                  type="password"
                  value={twoFaPassword}
                  onChange={(e) => setTwoFaPassword(e.target.value)}
                  placeholder="Current password"
                  autoComplete="current-password"
                  className={`${inputClass} max-w-xs`}
                />
                <button
                  type="submit"
                  disabled={twoFaLoading}
                  className="flex items-center gap-2 px-4 py-2.5 bg-panel text-status-hallucinated rounded text-sm font-semibold uppercase tracking-wider border-2 border-status-hallucinated hover:bg-red-50 disabled:opacity-50"
                >
                  {twoFaLoading && <Loader2 className="w-4 h-4 animate-spin" />}
                  Confirm
                </button>
                <button
                  type="button"
                  onClick={() => { setShowDisable2fa(false); setTwoFaPassword(''); setTwoFaError(''); }}
                  className="px-4 py-2.5 text-sm font-semibold uppercase tracking-wider text-text-medium border border-border-light rounded hover:bg-row-hover"
                >
                  Cancel
                </button>
              </form>
            )}
          </div>
        </div>

        {/* SECTION 4: SESSIONS & SIGN OUT (M8 / H8) */}
        <div className="bg-panel rounded border border-border-light overflow-hidden">
          <SectionHeader number="4" title="SESSION MANAGEMENT" />

          <div className="p-4 space-y-3">
            <Message type="error">{sessionsError}</Message>

            <p className="text-sm text-text-medium">Devices currently signed in to your account.</p>

            <div className="border border-border-light rounded-sm divide-y divide-border-light">
              {sessionsLoading ? (
                <div className="flex items-center justify-center py-6">
                  <Loader2 className="w-5 h-5 text-accent-teal animate-spin" />
                </div>
              ) : sessions.length === 0 ? (
                <p className="text-sm text-text-light p-4">No active sessions.</p>
              ) : (
                sessions.map((s) => (
                  <div key={s._id} className={`flex items-center gap-3 px-3 py-2.5 ${s.current ? 'bg-row-selected' : ''}`}>
                    <Smartphone className="w-4 h-4 text-text-light shrink-0" />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm text-text-dark truncate">
                        {describeDevice(s.device)}
                        {s.current && (
                          <span className="ml-2 text-[10px] font-semibold uppercase text-accent-teal">This device</span>
                        )}
                      </p>
                      <p className="text-xs text-text-light">
                        IP <span className="font-mono">{s.ipAddress}</span> · Last active{' '}
                        {s.lastActive ? new Date(s.lastActive).toLocaleString() : '—'}
                      </p>
                    </div>
                    <button
                      onClick={() => handleRevokeSession(s)}
                      className="flex items-center gap-1 text-xs font-medium text-text-medium hover:text-status-hallucinated transition-colors shrink-0"
                      title={s.current ? 'Sign out of this device' : 'Sign out this device'}
                    >
                      <X className="w-3.5 h-3.5" />
                      Sign out
                    </button>
                  </div>
                ))
              )}
            </div>

            <div className="flex flex-wrap gap-3">
              <button
                onClick={handleSignOut}
                className="flex items-center gap-2 px-4 py-2.5 bg-chrome-section text-white rounded text-sm font-semibold uppercase tracking-wider
                           hover:bg-chrome-section-alt transition-colors"
              >
                <LogOut className="w-4 h-4" />
                Sign Out
              </button>

              <button
                onClick={handleSignOutAll}
                className="flex items-center gap-2 px-4 py-2.5 bg-panel text-status-hallucinated rounded text-sm font-semibold uppercase tracking-wider
                           border-2 border-status-hallucinated hover:bg-red-50 transition-colors"
              >
                <LogOut className="w-4 h-4" />
                Sign Out All Devices
              </button>
            </div>
          </div>
        </div>

        {/* SECTION 5: DATA RETENTION (F19) */}
        <DataRetentionPanel number="5" />
      </div>
    </Layout>
  );
}
