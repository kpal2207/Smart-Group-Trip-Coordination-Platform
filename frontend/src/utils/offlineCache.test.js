import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  CACHED_USER_KEY,
  getOfflineReadOnlyMessage,
  getUserScopedTripsStorageKey,
  handleAccountSwitchCleanup,
  isAppOffline,
  loadUserScopedOfflineTrips,
  recoverOfflineUserProfile,
  saveCachedUserProfile,
  saveUserScopedOfflineTrips,
} from './offlineCache.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    get length() {
      return map.size;
    },
    key: (idx) => Array.from(map.keys())[idx] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

describe('Offline identity recovery, account isolation, and read-only guards', () => {
  it('recovers cached user identity when offline or on network failure for the same account', () => {
    const storage = createMemoryStorage();
    saveCachedUserProfile({ id: 7, email: 'jay@example.com', name: 'Jay' }, storage);

    const recovered = recoverOfflineUserProfile({
      sessionUser: { email: 'JAY@example.com' },
      error: new Error('Network Error'),
      isOffline: true,
      storage,
    });
    assert.deepEqual(recovered, {
      id: 7,
      email: 'jay@example.com',
      name: 'Jay',
      role: null,
    });
  });

  it('refuses offline recovery on 401/403 auth errors or mismatched account email', () => {
    const storage = createMemoryStorage();
    saveCachedUserProfile({ id: 7, email: 'jay@example.com', name: 'Jay' }, storage);

    const authRejected = recoverOfflineUserProfile({
      sessionUser: { email: 'jay@example.com' },
      error: { response: { status: 401 } },
      isOffline: true,
      storage,
    });
    assert.equal(authRejected, null);

    const mismatched = recoverOfflineUserProfile({
      sessionUser: { email: 'other@example.com' },
      error: new Error('Network Error'),
      isOffline: true,
      storage,
    });
    assert.equal(mismatched, null);
  });

  it('clears TanStack Query cache and offline user data on account switch or sign-out', () => {
    const storage = createMemoryStorage();
    saveCachedUserProfile({ id: 1, email: 'user1@example.com', name: 'User 1' }, storage);
    saveUserScopedOfflineTrips(1, [{ id: 10, title: 'User 1 Trip' }], storage);

    let cleared = 0;
    const queryClient = { clear: () => { cleared += 1; } };

    const switched = handleAccountSwitchCleanup({
      previousUserKey: 'id:1',
      nextUser: { id: 2, email: 'user2@example.com', name: 'User 2' },
      queryClient,
      storage,
    });
    assert.equal(switched.switched, true);
    assert.equal(cleared, 1);
    assert.equal(storage.getItem(CACHED_USER_KEY), null);
    assert.deepEqual(loadUserScopedOfflineTrips(1, storage), []);

    const signedOut = handleAccountSwitchCleanup({
      previousUserKey: 'id:2',
      nextUser: null,
      queryClient,
      storage,
    });
    assert.equal(signedOut.signedOut, true);
    assert.equal(cleared, 2);
  });

  it('isolates cached offline trips by user ID', () => {
    const storage = createMemoryStorage();
    saveUserScopedOfflineTrips(1, [{ id: 100, title: 'Goa Drive' }], storage);
    saveUserScopedOfflineTrips(2, [{ id: 200, title: 'Manali Run' }], storage);

    assert.notEqual(getUserScopedTripsStorageKey(1), getUserScopedTripsStorageKey(2));
    assert.deepEqual(loadUserScopedOfflineTrips(1, storage).map((t) => t.id), [100]);
    assert.deepEqual(loadUserScopedOfflineTrips(2, storage).map((t) => t.id), [200]);
    assert.deepEqual(loadUserScopedOfflineTrips(999, storage), []);
  });

  it('detects offline read-only state and formats guard messages', () => {
    assert.equal(isAppOffline({ onLine: false }), true);
    assert.equal(isAppOffline({ onLine: true }), false);
    assert.match(getOfflineReadOnlyMessage('Saving meeting point'), /offline/i);
  });
});
