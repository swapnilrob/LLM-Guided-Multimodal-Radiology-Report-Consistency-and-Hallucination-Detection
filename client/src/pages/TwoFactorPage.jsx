import { useState, useRef, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { ShieldCheck, AlertCircle, Loader2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { verifyTwoFactorLogin, verifyRecoveryCode, resendEmailCode } from '../api/authApi';

export default function TwoFactorPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { login } = useAuth();

  // Get the temporary token passed from the login page
  const tempToken = location.state?.tempToken || '';
  const userEmail = location.state?.email || '';
  const from = location.state?.from || '/';
  const byEmail = location.state?.method === 'email';

  // F16 — recovery code instead of a 6-digit code
  const [useRecovery, setUseRecovery] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState('');
  const [notice, setNotice] = useState(
    byEmail && location.state?.emailSent === false ? 'The email could not be sent. Try again, or use a recovery code.' : ''
  );

  // ── State for the 6 digit inputs ──
  const [digits, setDigits] = useState(['', '', '', '', '', '']);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  // Refs for each input so we can auto-focus the next one
  const inputRefs = useRef([]);

  // If no temp token, redirect back to login
  useEffect(() => {
    if (!tempToken) {
      navigate('/login', { replace: true });
    }
  }, [tempToken, navigate]);

  // ── Handle digit input ──
  const handleDigitChange = (index, value) => {
    // Only allow single digits
    if (value && !/^\d$/.test(value)) return;

    const newDigits = [...digits];
    newDigits[index] = value;
    setDigits(newDigits);
    setError('');

    // Auto-focus next input when a digit is entered
    if (value && index < 5) {
      inputRefs.current[index + 1]?.focus();
    }

    // Auto-submit when all 6 digits are entered
    if (value && index === 5) {
      const code = newDigits.join('');
      if (code.length === 6) {
        handleSubmit(code);
      }
    }
  };

  // ── Handle backspace ──
  const handleKeyDown = (index, e) => {
    if (e.key === 'Backspace' && !digits[index] && index > 0) {
      // Move focus to previous input on backspace when current is empty
      inputRefs.current[index - 1]?.focus();
    }
  };

  // ── Handle paste (user pastes full 6-digit code) ──
  const handlePaste = (e) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (pasted.length === 0) return;

    const newDigits = [...digits];
    for (let i = 0; i < 6; i++) {
      newDigits[i] = pasted[i] || '';
    }
    setDigits(newDigits);

    // Focus the appropriate input
    const nextEmpty = pasted.length < 6 ? pasted.length : 5;
    inputRefs.current[nextEmpty]?.focus();

    // Auto-submit if full code pasted
    if (pasted.length === 6) {
      handleSubmit(pasted);
    }
  };

  // ── Submit the TOTP code ──
  const handleSubmit = async (code) => {
    if (!useRecovery && (!code || code.length !== 6)) {
      setError('Please enter all 6 digits.');
      return;
    }

    setError('');
    setLoading(true);

    try {
      const data = await (useRecovery ? verifyRecoveryCode(tempToken, recoveryCode) : verifyTwoFactorLogin(tempToken, code));

      // Success — save user and token, go to the page the user wanted
      login(data.user, data.accessToken);
      navigate(from, { replace: true });
    } catch (err) {
      // The 5-minute sign-in window has passed — start again from the login page
      if (err.response?.data?.code === 'TEMP_TOKEN_INVALID') {
        navigate('/login', {
          replace: true,
          state: { from, notice: 'Your sign-in attempt expired. Please sign in again.' },
        });
        return;
      }
      const message = err.response?.data?.message || 'Invalid code. Please try again.';
      setError(message);
      // Clear the digits so user can try again
      setDigits(['', '', '', '', '', '']);
      inputRefs.current[0]?.focus();
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    setError('');
    try {
      setNotice((await resendEmailCode(tempToken)).message);
    } catch (err) {
      setNotice('');
      setError(err.response?.data?.message || 'The email could not be sent.');
    }
  };

  // ── Manual submit button click ──
  const handleButtonClick = () => {
    const code = digits.join('');
    handleSubmit(code);
  };

  return (
    <div className="min-h-screen bg-page flex items-center justify-center px-4">
      <div className="bg-panel w-full max-w-md rounded border border-border-light p-8">

        {/* ── Logo / Title ── */}
        <div className="flex flex-col items-center mb-8">
          <div className="w-12 h-12 bg-chrome-dark rounded-lg flex items-center justify-center mb-3">
            <ShieldCheck className="w-6 h-6 text-white" />
          </div>
          <h1 className="text-xl font-bold text-chrome-dark">
            Two-Factor Authentication
          </h1>
          <p className="text-text-medium text-sm mt-1 text-center">
            {useRecovery
              ? 'Enter one of your recovery codes'
              : byEmail
              ? 'Enter the 6-digit code we sent to your email'
              : 'Enter the 6-digit code from your authenticator app'}
          </p>
          {userEmail && (
            <p className="text-text-light text-xs mt-1">{userEmail}</p>
          )}
        </div>

        {/* ── Error message ── */}
        {error && (
          <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded text-status-hallucinated text-sm flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {notice && !error && <p role="status" className="mb-4 text-sm text-text-medium text-center">{notice}</p>}

        {useRecovery && (
          <input
            aria-label="Recovery code"
            value={recoveryCode}
            onChange={(e) => setRecoveryCode(e.target.value.toUpperCase())}
            onKeyDown={(e) => e.key === 'Enter' && recoveryCode.trim() && handleSubmit()}
            placeholder="XXXX-XXXX"
            autoFocus
            className="w-full mb-6 py-3 text-center text-lg font-mono tracking-widest rounded bg-input-bg border border-border-light text-text-dark focus:border-border-focus focus:outline-none"
          />
        )}

        {/* ── 6-digit code input ── */}
        <div className={`${useRecovery ? 'hidden' : 'flex'} justify-center gap-2 mb-6`} onPaste={handlePaste}>
          {digits.map((digit, index) => (
            <input
              key={index}
              ref={(el) => (inputRefs.current[index] = el)}
              type="text"
              aria-label={`Digit ${index + 1}`}
              inputMode="numeric"
              maxLength={1}
              value={digit}
              onChange={(e) => handleDigitChange(index, e.target.value)}
              onKeyDown={(e) => handleKeyDown(index, e)}
              disabled={loading}
              className={`w-12 h-14 text-center text-xl font-bold rounded
                         bg-input-bg border text-text-dark
                         focus:border-border-focus focus:ring-1 focus:ring-border-focus focus:outline-none
                         transition-colors
                         disabled:opacity-50
                         ${error ? 'border-status-hallucinated' : 'border-border-light'}`}
            />
          ))}
        </div>

        {/* ── Verify button ── */}
        <button
          onClick={handleButtonClick}
          disabled={loading || (useRecovery ? !recoveryCode.trim() : digits.join('').length !== 6)}
          className="w-full bg-chrome-section text-white py-3 rounded font-semibold text-sm uppercase tracking-wider
                     hover:bg-chrome-section-alt transition-colors
                     disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {loading ? (
            <span className="flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              Verifying...
            </span>
          ) : (
            'Verify Code'
          )}
        </button>

        {/* ── Help text ── */}
        <div className="mt-6 text-center space-y-2">
          <div className="flex justify-center gap-4">
            {byEmail && !useRecovery && (
              <button onClick={handleResend} className="text-xs text-accent-teal hover:underline">Send a new code</button>
            )}
            <button
              onClick={() => { setUseRecovery(!useRecovery); setError(''); }}
              className="text-xs text-accent-teal hover:underline"
            >
              {useRecovery ? 'Use a 6-digit code' : 'Use a recovery code'}
            </button>
          </div>
          <button
            onClick={() => navigate('/login', { state: { from } })}
            className="text-xs text-accent-teal hover:underline"
          >
            Back to Sign In
          </button>
        </div>
      </div>
    </div>
  );
} 