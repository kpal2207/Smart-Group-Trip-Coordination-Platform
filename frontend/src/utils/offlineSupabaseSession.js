import { restoreOfflineUserFromProfile } from './offlineAuthProfile.js';

export function getSupabaseAuthStorageKey(supabaseUrl) {
  try {
    const projectRef = new URL(supabaseUrl).hostname.split('.')[0];
    return projectRef ? `sb-${projectRef}-auth-token` : null;
  } catch {
    return null;
  }
}

export function readStoredSupabaseSessionUserId(storage, storageKey) {
  if (!storage || !storageKey || typeof storage.getItem !== 'function') return null;
  try {
    const savedSession = JSON.parse(storage.getItem(storageKey) || 'null');
    const userId = savedSession?.user?.id;
    const refreshToken = savedSession?.refresh_token;
    if (userId == null || String(userId).trim() === '') return null;
    if (typeof refreshToken !== 'string' || refreshToken.trim() === '') return null;
    return String(userId);
  } catch {
    return null;
  }
}

export function isSupabaseCredentialsRejected(error) {
  if (!error) return false;
  const status = Number(error.status ?? error.context?.status ?? error.response?.status);
  return [400, 401, 403].includes(status) || [
    'AuthApiError',
    'AuthInvalidCredentialsError',
    'AuthInvalidTokenResponseError',
  ].includes(error.name);
}

function canUseOfflineIdentity(error, isOnline) {
  if (isSupabaseCredentialsRejected(error)) return false;
  if (isOnline === false) return true;
  if (error?.name === 'AuthRetryableFetchError') return true;
  return error?.name === 'TypeError' && /fetch|network|connection|offline/i.test(error.message || '');
}

export function getStoredOfflineIdentity({
  storage,
  storageKey,
  profileKey,
  error,
  isOnline,
}) {
  if (!canUseOfflineIdentity(error, isOnline)) return null;

  const supabaseUserId = readStoredSupabaseSessionUserId(storage, storageKey);
  if (!supabaseUserId) return null;

  try {
    const profile = JSON.parse(storage.getItem(profileKey) || 'null');
    const user = restoreOfflineUserFromProfile(profile, supabaseUserId);
    return user ? { user, supabaseUserId } : null;
  } catch {
    return null;
  }
}

export async function clearSupabaseAuthStorage(storage, storageKey) {
  if (!storage || !storageKey || typeof storage.removeItem !== 'function') return;
  const keys = [storageKey, `${storageKey}-code-verifier`];
  const failures = [];
  for (const key of keys) {
    try {
      await storage.removeItem(key);
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length) throw failures[0];
}

export async function signOutAndClearSupabaseStorage({
  auth,
  storage,
  storageKey,
  onError = () => {},
}) {
  let cleanupError = null;

  // Remove persisted credentials before calling the SDK. This prevents an
  // expired refresh token from being retried before Supabase clears storage.
  try {
    await clearSupabaseAuthStorage(storage, storageKey);
  } catch (error) {
    cleanupError = error;
  }

  try {
    if (typeof auth?.signOut === 'function') {
      const result = await auth.signOut({ scope: 'local' });
      if (result?.error) onError(result.error);
    }
  } catch (error) {
    // A local sign-out must still clear this device when the network request fails.
    onError(error);
  } finally {
    try {
      await clearSupabaseAuthStorage(storage, storageKey);
    } catch (error) {
      cleanupError = cleanupError || error;
    }
  }

  if (cleanupError) throw cleanupError;
}
