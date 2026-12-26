import API from './axios';

// F24 / F25 / F28 — display, walkthrough and notification settings
export const getPreferences = async () => (await API.get('/auth/preferences')).data;
export const updatePreferences = async (changes) => (await API.patch('/auth/preferences', changes)).data;
