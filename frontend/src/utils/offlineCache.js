/**
 * Offline identity recovery, account-switch cache cleanup, user-scoped offline
 * trip storage, and offline read-only guard helpers.
 *
 * Kept free of React imports so all isolation and recovery logic can be
 * unit-tested deterministically with `node --test`.
 */

export const CACHED_USER_KEY = 'convoysync_cached_user_profile';
export const OFFLINE_TRIPS_KEY_PREFIX = 'convoysync_offline_trips:';

function getStorage(storageOverride) {
  if (storageOverride) return storageOverride;
  if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
    return globalThis.localStorage;
  }
  return null;
}

export function isAppOffline(navigatorOverride = null) {
  const nav = navigatorOverride ?? (typeof globalThis !== 'undefined' ? globalThis.navigator : null);
  return Boolean(nav && nav.onLine === false);
}

export function getOfflineReadOnlyMessage(actionLabel = 'This action') {
  return `You are currently offline. ${actionLabel} is unavailable in read-only offline mode.`;
}

export function normalizeUserIdentityKey(user) {
  if (!user || typeof user !== 'object') return null;
  if (user.id != null) return `id:${String(user.id)}`;
  if (typeof user.email === 'string' && user.email.trim()) {
    return `email:${user.email.trim().toLowerCase()}`;
  }
  return null;
}

export function saveCachedUserProfile(user, storageOverride = null) {
  const storage = getStorage(storageOverride);
  if (!storage || !user || typeof user !== 'object') return false;
  const email = typeof user.email === 'string' ? user.email.trim().toLowerCase() : '';
  if (!user.id && !email) return false;
  try {
    storage.setItem(
      CACHED_USER_KEY,
      JSON.stringify({
        id: user.id ?? null,
        email: user.email ?? '',
        name: user.name ?? '',
        role: user.role ?? null,
      })
    );
    return true;
  } catch {
    return false;
  }
}

export function clearCachedUserProfile(storageOverride = null) {
  const storage = getStorage(storageOverride);
  if (!storage) return;
  try {
    storage.removeItem(CACHED_USER_KEY);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Recovers cached user identity ONLY when operating offline (network error) and
 * the cached profile matches the active Supabase session user.
 */
export function recoverOfflineUserProfile({
  sessionUser = null,
  error = null,
  isOffline = isAppOffline(),
  storage = null,
} = {}) {
  // Never recover identity after an explicit server auth rejection (401/403).
  const status = error?.response?.status;
  if (status === 401 || status === 403) {
    return null;
  }

  const isNetworkFailure = !error?.response;
  if (!isOffline && !isNetworkFailure) {
    return null;
  }

  const store = getStorage(storage);
  const sessionEmail =
    typeof sessionUser?.email === 'string' ? sessionUser.email.trim().toLowerCase() : '';

  if (store) {
    try {
      const raw = store.getItem(CACHED_USER_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        const cachedEmail =
          typeof parsed?.email === 'string' ? parsed.email.trim().toLowerCase() : '';
        if (!sessionEmail || !cachedEmail || sessionEmail === cachedEmail) {
          return parsed;
        }
        // Cached profile belongs to a different account — do not leak it.
        return null;
      }
    } catch {
      // Fall through to sessionUser fallback
    }
  }

  if (sessionEmail) {
    return {
      id: null,
      email: sessionUser.email,
      name: sessionUser.user_metadata?.name || sessionUser.email,
      _offlineRecovered: true,
    };
  }

  return null;
}

export function getUserScopedTripsStorageKey(userId) {
  if (userId == null || userId === '') return null;
  return `${OFFLINE_TRIPS_KEY_PREFIX}${String(userId)}`;
}

export function saveUserScopedOfflineTrips(userId, trips, storageOverride = null) {
  const key = getUserScopedTripsStorageKey(userId);
  const storage = getStorage(storageOverride);
  if (!key || !storage || !Array.isArray(trips)) return false;
  try {
    storage.setItem(key, JSON.stringify(trips));
    return true;
  } catch {
    return false;
  }
}

export function loadUserScopedOfflineTrips(userId, storageOverride = null) {
  const key = getUserScopedTripsStorageKey(userId);
  const storage = getStorage(storageOverride);
  if (!key || !storage) return [];
  try {
    const raw = storage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function clearAllUserScopedOfflineTrips(storageOverride = null) {
  const storage = getStorage(storageOverride);
  if (!storage) return;
  try {
    const keysToRemove = [];
    for (let i = 0; i < storage.length; i += 1) {
      const k = storage.key(i);
      if (typeof k === 'string' && k.startsWith(OFFLINE_TRIPS_KEY_PREFIX)) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      storage.removeItem(k);
    }
  } catch {
    // Ignore storage errors
  }
}

/**
 * Handles account transitions and logout cleanup:
 * Clears TanStack Query cache and offline user data whenever the active user
 * changes or signs out.
 */
export function handleAccountSwitchCleanup({
  previousUserKey = null,
  nextUser = null,
  queryClient = null,
  storage = null,
} = {}) {
  const nextUserKey = normalizeUserIdentityKey(nextUser);
  const switched = Boolean(previousUserKey && nextUserKey && previousUserKey !== nextUserKey);
  const signedOut = Boolean(previousUserKey && !nextUserKey);

  if (switched || signedOut) {
    queryClient?.clear?.();
    clearCachedUserProfile(storage);
    if (switched) {
      clearAllUserScopedOfflineTrips(storage);
    }
  }

  return {
    switched,
    signedOut,
    nextUserKey,
  };
}
