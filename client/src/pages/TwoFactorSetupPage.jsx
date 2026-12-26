import { useAuth } from '../context/AuthContext';
import TwoFactorPanel from '../components/settings/TwoFactorPanel';

/** F16 — shown instead of the app while a required 2FA is not set up. */
export default function TwoFactorSetupPage() {
  const { logout } = useAuth();
  return (
    <div className="min-h-screen bg-page flex items-center justify-center p-4">
      <div className="bg-panel w-full max-w-lg rounded border border-border-light p-6">
        <h1 className="text-xl font-bold text-text-dark">Set up two-factor authentication</h1>
        <p className="text-sm text-text-medium mt-1 mb-4">Your role can see medical data, so it needs a second sign-in step. This takes about a minute.</p>
        <TwoFactorPanel />
        <button onClick={() => logout()} className="mt-5 text-xs text-accent-teal hover:underline">Sign out</button>
      </div>
    </div>
  );
}
