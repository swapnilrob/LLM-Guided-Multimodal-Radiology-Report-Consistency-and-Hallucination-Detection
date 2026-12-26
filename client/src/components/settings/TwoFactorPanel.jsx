import { useState } from 'react';
import { AlertCircle, Check, Copy, Download, Key, Loader2, Mail, Smartphone } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  setupTwoFactor, confirmTwoFactor, disableTwoFactor, setupEmailTwoFactor, confirmEmailTwoFactor, newRecoveryCodes,
} from '../../api/authApi';

const input =
  'bg-input-bg border border-border-light rounded px-3 py-2.5 text-sm text-text-dark placeholder:text-text-light focus:border-border-focus focus:outline-none';
const primary =
  'flex items-center gap-2 bg-chrome-section text-white px-5 py-2.5 rounded text-sm font-semibold uppercase tracking-wider hover:bg-chrome-section-alt disabled:opacity-50';
const secondary =
  'flex items-center gap-2 px-4 py-2.5 text-sm font-semibold uppercase tracking-wider text-text-dark border border-border-light rounded hover:bg-row-hover disabled:opacity-50';

/** Shown once, right after the codes were created. */
function RecoveryCodes({ codes, onDone }) {
  const [copied, setCopied] = useState(false);
  const text = codes.join('\n');

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([`Radiology Report Checker — recovery codes\n\n${text}\n`], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'recovery-codes.txt';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="border border-status-mismatch rounded p-4 space-y-3">
      <p className="text-sm font-semibold text-text-dark">Save your recovery codes now</p>
      <p className="text-sm text-text-medium">
        If you lose your phone or email, each code signs you in once. They are not shown again.
      </p>
      <ul className="grid grid-cols-2 gap-x-6 gap-y-1 font-mono text-sm text-text-dark bg-input-bg border border-border-light rounded p-3">
        {codes.map((c) => <li key={c}>{c}</li>)}
      </ul>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={copy} className={secondary}>
          {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
        <button type="button" onClick={download} className={secondary}><Download className="w-4 h-4" />Download</button>
        <button type="button" onClick={onDone} className={primary}>I saved them</button>
      </div>
    </div>
  );
}

/** M4 / F16 — two-factor authentication: app or email codes, and recovery codes. */
export default function TwoFactorPanel() {
  const { user, updateUser } = useAuth();
  const [setup, setSetup] = useState(null); // { method: 'totp', qrCode, secret } | { method: 'email' }
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState(null);
  const [asking, setAsking] = useState(null); // 'disable' | 'codes'
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const run = async (action, fallback) => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await action();
    } catch (err) {
      setError(err.response?.data?.message || fallback);
    } finally {
      setBusy(false);
    }
  };

  const start = (method) =>
    run(async () => {
      setCode('');
      if (method === 'email') {
        await setupEmailTwoFactor();
        setSetup({ method });
      } else {
        const data = await setupTwoFactor();
        setSetup({ method, qrCode: data.qrCode, secret: data.secret });
      }
    }, 'Could not start the setup.');

  const confirm = (e) => {
    e.preventDefault();
    run(async () => {
      const data = await (setup.method === 'email' ? confirmEmailTwoFactor(code) : confirmTwoFactor(code));
      setCodes(data.recoveryCodes);
      setSetup(null);
    }, 'That code did not work.');
  };

  const submitPassword = (e) => {
    e.preventDefault();
    run(async () => {
      if (asking === 'disable') {
        await disableTwoFactor(password);
        updateUser({ twoFactorEnabled: false });
        setMessage('Two-factor authentication is off.');
      } else {
        setCodes((await newRecoveryCodes(password)).recoveryCodes);
      }
      setAsking(null);
      setPassword('');
    }, 'That did not work. Please try again.');
  };

  const finish = () => {
    setCodes(null);
    // Set here and not earlier: this also closes the "set up 2FA first" page
    updateUser({ twoFactorEnabled: true, twoFactorSetupRequired: false });
  };

  const enabled = !!user?.twoFactorEnabled;

  return (
    <div className="space-y-3">
      {message && (
        <p className="flex items-center gap-2 text-sm text-status-verified"><Check className="w-4 h-4" />{message}</p>
      )}
      {error && (
        <p role="alert" className="flex items-center gap-2 text-sm text-status-hallucinated">
          <AlertCircle className="w-4 h-4 shrink-0" />{error}
        </p>
      )}

      {codes ? (
        <RecoveryCodes codes={codes} onDone={finish} />
      ) : (
        <>
          <p className="flex items-center gap-2 text-sm text-text-dark">
            <Key className="w-4 h-4 text-text-light" />
            Status:{' '}
            {enabled ? (
              <span className="font-semibold text-status-verified">
                On ({user.twoFactorMethod === 'email' ? 'codes by email' : 'authenticator app'})
              </span>
            ) : (
              <span className="font-semibold text-text-medium">Off</span>
            )}
          </p>

          {!enabled && !setup && (
            <>
              <p className="text-sm text-text-medium">Add a second step to sign-in. An authenticator app is the safer choice.</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => start('totp')} disabled={busy} className={primary}>
                  <Smartphone className="w-4 h-4" />Use an app
                </button>
                <button type="button" onClick={() => start('email')} disabled={busy} className={secondary}>
                  <Mail className="w-4 h-4" />Use email codes
                </button>
              </div>
            </>
          )}

          {!enabled && setup && (
            <form onSubmit={confirm} className="space-y-3">
              {setup.method === 'totp' ? (
                <>
                  <p className="text-sm text-text-dark">1. Scan this QR code with your authenticator app.</p>
                  <img src={setup.qrCode} alt="QR code for your authenticator app" className="w-44 h-44 border border-border-light rounded-sm bg-white" />
                  <p className="text-xs text-text-medium">
                    Can't scan it? Enter this key: <span className="font-mono text-text-dark break-all">{setup.secret}</span>
                  </p>
                  <p className="text-sm text-text-dark">2. Enter the 6-digit code the app shows.</p>
                </>
              ) : (
                <p className="text-sm text-text-dark">We sent a 6-digit code to {user?.email}. Enter it here.</p>
              )}
              <div className="flex flex-wrap gap-2">
                <input
                  aria-label="6-digit code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                  placeholder="123456" className={`${input} w-32 font-mono tracking-widest`}
                />
                <button type="submit" disabled={busy || code.length !== 6} className={primary}>
                  {busy && <Loader2 className="w-4 h-4 animate-spin" />}Turn on
                </button>
                <button type="button" onClick={() => setSetup(null)} className={secondary}>Cancel</button>
              </div>
            </form>
          )}

          {enabled && !asking && (
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setAsking('codes')} className={secondary}>New recovery codes</button>
              {user.twoFactorRequired ? (
                <p className="text-xs text-text-medium self-center">Your role requires two-factor authentication.</p>
              ) : (
                <button
                  type="button" onClick={() => setAsking('disable')}
                  className="px-4 py-2.5 text-status-hallucinated rounded text-sm font-semibold uppercase tracking-wider border-2 border-status-hallucinated hover:bg-red-50"
                >
                  Turn off
                </button>
              )}
            </div>
          )}

          {enabled && asking && (
            <form onSubmit={submitPassword} className="flex flex-wrap gap-2">
              <input
                type="password" aria-label="Current password" autoComplete="current-password" value={password}
                onChange={(e) => setPassword(e.target.value)} placeholder="Current password" className={`${input} max-w-xs`}
              />
              <button type="submit" disabled={busy || !password} className={primary}>
                {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                {asking === 'disable' ? 'Turn off' : 'Create codes'}
              </button>
              <button type="button" onClick={() => { setAsking(null); setPassword(''); setError(''); }} className={secondary}>Cancel</button>
            </form>
          )}
        </>
      )}
    </div>
  );
}
