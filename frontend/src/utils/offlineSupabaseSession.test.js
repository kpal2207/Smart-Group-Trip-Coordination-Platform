import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clearSupabaseAuthStorage,
  getStoredOfflineIdentity,
  getSupabaseAuthStorageKey,
  isSupabaseCredentialsRejected,
  readStoredSupabaseSessionUserId,
  signOutAndClearSupabaseStorage,
} from './offlineSupabaseSession.js';

function makeStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); },
    removeItem(key) { values.delete(key); },
  };
}

const storageKey = 'sb-project-ref-auth-token';
const profileKey = 'convoysync:offline-auth-profile';
const storedSession = JSON.stringify({
  access_token: 'expired-access-token',
  refresh_token: 'stored-refresh-token',
  user: { id: 'supabase-user-a' },
});
const storedProfile = JSON.stringify({
  supabaseUserId: 'supabase-user-a',
  backendUserId: 17,
});

test('derives the same default Supabase auth storage key used by supabase-js', () => {
  assert.equal(getSupabaseAuthStorageKey('https://project-ref.supabase.co'), storageKey);
  assert.equal(getSupabaseAuthStorageKey('not a url'), null);
});

test('reads the matching account identity from the persisted expired session', () => {
  const storage = makeStorage({ [storageKey]: storedSession });
  assert.equal(readStoredSupabaseSessionUserId(storage, storageKey), 'supabase-user-a');
});

test('restores only the last verified mapping for the same persisted Supabase account while offline', () => {
  const storage = makeStorage({ [storageKey]: storedSession, [profileKey]: storedProfile });
  const result = getStoredOfflineIdentity({
    storage,
    storageKey,
    profileKey,
    error: { name: 'AuthRetryableFetchError' },
    isOnline: false,
  });
  assert.deepEqual(result, {
    supabaseUserId: 'supabase-user-a',
    user: { id: '17', __offlineProfile: true },
  });
});

test('does not restore a cached mapping for a different Supabase account', () => {
  const storage = makeStorage({
    [storageKey]: JSON.stringify({ refresh_token: 'refresh', user: { id: 'supabase-user-b' } }),
    [profileKey]: storedProfile,
  });
  assert.equal(getStoredOfflineIdentity({
    storage, storageKey, profileKey, error: new TypeError('Failed to fetch'), isOnline: false,
  }), null);
});

test('does not restore after rejected credentials even when the browser reports offline', () => {
  assert.equal(isSupabaseCredentialsRejected({ status: 400 }), true);
  assert.equal(isSupabaseCredentialsRejected({ name: 'AuthApiError', status: 400 }), true);
  const storage = makeStorage({ [storageKey]: storedSession, [profileKey]: storedProfile });
  assert.equal(getStoredOfflineIdentity({
    storage, storageKey, profileKey,
    error: { name: 'AuthApiError', status: 400 },
    isOnline: false,
  }), null);
});

test('does not restore when an explicit logout left no persisted Supabase session', () => {
  const storage = makeStorage({ [profileKey]: storedProfile });
  assert.equal(getStoredOfflineIdentity({
    storage, storageKey, profileKey, error: null, isOnline: false,
  }), null);
});

test('does not restore a malformed session or one without a refresh token', () => {
  assert.equal(readStoredSupabaseSessionUserId(makeStorage({ [storageKey]: '{bad json' }), storageKey), null);
  const storage = makeStorage({
    [storageKey]: JSON.stringify({ user: { id: 'supabase-user-a' } }),
    [profileKey]: storedProfile,
  });
  assert.equal(getStoredOfflineIdentity({
    storage, storageKey, profileKey, error: null, isOnline: false,
  }), null);
});

test('clears the local session and PKCE verifier storage keys', async () => {
  const storage = makeStorage({ [storageKey]: storedSession, [`${storageKey}-code-verifier`]: 'pkce' });
  await clearSupabaseAuthStorage(storage, storageKey);
  assert.equal(storage.getItem(storageKey), null);
  assert.equal(storage.getItem(`${storageKey}-code-verifier`), null);
});

test('offline logout uses local scope and still clears storage when Supabase signOut throws', async () => {
  const storage = makeStorage({ [storageKey]: storedSession, [`${storageKey}-code-verifier`]: 'pkce' });
  let scope = null;
  let reportedError = false;
  await signOutAndClearSupabaseStorage({
    auth: {
      async signOut(options) {
        scope = options.scope;
        throw new Error('network unavailable');
      },
    },
    storage,
    storageKey,
    onError: () => { reportedError = true; },
  });
  assert.equal(scope, 'local');
  assert.equal(reportedError, true);
  assert.equal(storage.getItem(storageKey), null);
  assert.equal(storage.getItem(`${storageKey}-code-verifier`), null);
});
