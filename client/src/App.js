import AdminPage from './pages/AdminPage';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { ThemeProvider } from './context/ThemeContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import { NotificationProvider } from './context/NotificationContext';
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';
import DashboardPage from './pages/DashboardPage';
import UploadPage from './pages/UploadPage';
import ResultsPage from './pages/ResultsPage';
import HistoryPage from './pages/HistoryPage';
import SettingsPage from './pages/SettingsPage';
import ProcessingPage from './pages/ProcessingPage';
import TwoFactorPage from './pages/TwoFactorPage';
import AnalyticsPage from './pages/AnalyticsPage';
import SharedResultsPage from './pages/SharedResultsPage';
import TeamsPage from './pages/TeamsPage';
import BatchPage from './pages/BatchPage';
import BatchResultsPage from './pages/BatchResultsPage';
import ComparePage from './pages/ComparePage';
import GlossaryPage from './pages/GlossaryPage';
import SupportPage from './pages/SupportPage';
import ResetPasswordPage from './pages/ResetPasswordPage';
import TwoFactorSetupPage from './pages/TwoFactorSetupPage';
import DisplaySync from './context/DisplaySync';

// ── Protected Route wrapper ──
// Waits while a previous session is being restored (H2), then sends signed-out
// users to the login page and remembers where they wanted to go.
function ProtectedRoute({ children }) {
  const { user, isAuthenticated, initializing, signedOutByUser } = useAuth();
  const location = useLocation();

  if (initializing) {
    return (
      <div className="min-h-screen bg-page flex items-center justify-center">
        <Loader2 className="w-6 h-6 text-accent-teal animate-spin" />
      </div>
    );
  }

  if (!isAuthenticated) {
    // After an explicit sign-out, don't send the next user back to this page
    const state = signedOutByUser ? undefined : { from: location.pathname + location.search };
    return <Navigate to="/login" replace state={state} />;
  }

  // F16 — required two-factor authentication comes first
  if (user.twoFactorSetupRequired) return <TwoFactorSetupPage />;

  return children;
}

// ── Admin-only route (M21) ──
// Signed-in users without the admin role are sent to the dashboard instead of
// opening a page whose API calls would all fail with 403.
function AdminRoute({ children }) {
  const { user } = useAuth();
  return (
    <ProtectedRoute>
      {user?.role === 'admin' ? children : <Navigate to="/" replace />}
    </ProtectedRoute>
  );
}

// ── Main App ──
function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <DisplaySync />
        <NotificationProvider>
        <BrowserRouter>
          <Routes>
            {/* Public routes */}
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/two-factor" element={<TwoFactorPage />} />
            <Route path="/reset-password/:token" element={<ResetPasswordPage />} />

            {/* Shared analysis — public via token */}
            <Route path="/shared/:token" element={<SharedResultsPage />} />

            {/* Protected routes */}
            <Route
              path="/upload"
              element={
                <ProtectedRoute>
                  <UploadPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/processing/:id"
              element={
                <ProtectedRoute>
                  <ProcessingPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/results/:id"
              element={
                <ProtectedRoute>
                  <ResultsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/history"
              element={
                <ProtectedRoute>
                  <HistoryPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/analytics"
              element={
                <ProtectedRoute>
                  <AnalyticsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/teams"
              element={
                <ProtectedRoute>
                  <TeamsPage />
                </ProtectedRoute>
              }
            />
            {/* F11 — batch analysis */}
            <Route
              path="/batch"
              element={
                <ProtectedRoute>
                  <BatchPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/batch/:id"
              element={
                <ProtectedRoute>
                  <BatchResultsPage />
                </ProtectedRoute>
              }
            />

            {/* F12 — two analyses side by side */}
            <Route path="/compare/:first/:second" element={<ProtectedRoute><ComparePage /></ProtectedRoute>} />
            {/* F30 / F38 */}
            <Route path="/glossary" element={<ProtectedRoute><GlossaryPage /></ProtectedRoute>} />
            <Route path="/support" element={<ProtectedRoute><SupportPage /></ProtectedRoute>} />

            <Route
              path="/settings"
              element={
                <ProtectedRoute>
                  <SettingsPage />
                </ProtectedRoute>
              }
            />
            {/* ── Admin Panel (Phase 6) ── */}
            <Route
              path="/admin"
              element={
                <AdminRoute>
                  <AdminPage />
                </AdminRoute>
              }
            />
            <Route
              path="/"
              element={
                <ProtectedRoute>
                  <DashboardPage />
                </ProtectedRoute>
              }
            />
          </Routes>
        </BrowserRouter>
        </NotificationProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}

export default App;