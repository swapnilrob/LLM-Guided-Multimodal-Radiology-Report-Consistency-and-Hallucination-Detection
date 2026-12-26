import API from './axios';

// POST /api/auth/register — create a new account
export const registerUser = async (fullName, email, password) => {
  const response = await API.post('/auth/register', {
    fullName,
    email,
    password,
  });
  return response.data;
};

// POST /api/auth/login — sign in with email and password
// Returns { accessToken, user } or, when 2FA is on, { twoFactorRequired, tempToken }
export const loginUser = async (email, password) => {
  const response = await API.post('/auth/login', {
    email,
    password,
  });
  return response.data;
};

// POST /api/auth/verify-2fa — second step of a 2FA sign-in
export const verifyTwoFactorLogin = async (tempToken, twoFactorToken) => {
  const response = await API.post('/auth/verify-2fa', { tempToken, twoFactorToken });
  return response.data;
};

// POST /api/auth/logout — sign out (revokes this device's session)
export const logoutUser = async () => {
  const response = await API.post('/auth/logout');
  return response.data;
};

// GET /api/auth/me — get the currently logged-in user's profile
export const getMe = async () => {
  const response = await API.get('/auth/me');
  return response.data;
};

// PUT /api/auth/change-password — other devices are signed out
export const changePassword = async (currentPassword, newPassword) => {
  const response = await API.put('/auth/change-password', { currentPassword, newPassword });
  return response.data;
};

// --- Two-factor authentication management (M4) ---
export const setupTwoFactor = async () => {
  const response = await API.post('/auth/2fa/setup');
  return response.data; // { qrCode, secret }
};

export const confirmTwoFactor = async (token) => {
  const response = await API.post('/auth/2fa/verify', { token });
  return response.data;
};

export const disableTwoFactor = async (password) => {
  const response = await API.post('/auth/2fa/disable', { password });
  return response.data;
};

// --- F16: email codes and recovery codes ---
export const verifyRecoveryCode = async (tempToken, recoveryCode) =>
  (await API.post('/auth/verify-2fa', { tempToken, recoveryCode })).data;
export const resendEmailCode = async (tempToken) => (await API.post('/auth/2fa/resend', { tempToken })).data;
export const setupEmailTwoFactor = async () => (await API.post('/auth/2fa/email/setup')).data;
export const confirmEmailTwoFactor = async (token) => (await API.post('/auth/2fa/email/verify', { token })).data;
export const newRecoveryCodes = async (password) => (await API.post('/auth/2fa/recovery-codes', { password })).data;

// --- F33: set a new password with the link from an admin ---
export const resetPassword = async (token, newPassword) =>
  (await API.post('/auth/reset-password', { token, newPassword })).data;
