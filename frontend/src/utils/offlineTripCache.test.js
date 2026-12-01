import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createOfflineTripCache,
  makeOfflineTripCacheKey,
  sanitizeOfflineTripSnapshot,
} from './offlineTripCache.js';

function createMemoryAdapter() {
  const records = new Map();
  return {
    records,
    async get(key) { return records.get(key)?.data ?? null; },
    async put(record) { records.set(record.key, record); },
    async deleteByUser(userId) {
      for (const [key, record] of records.entries()) {
        if (record.userId === String(userId)) records.delete(key);
      }
    },
  };
}

test('trip cache keys include both the authenticated user and trip identity', () => {
  assert.notEqual(
    makeOfflineTripCacheKey(17, 'trip', 42),
    makeOfflineTripCacheKey(18, 'trip', 42)
  );
  assert.throws(() => makeOfflineTripCacheKey(null, 'trip', 42), /userId is required/);
});

test('trip details are isolated between users with the same trip id', async () => {
  const cache = createOfflineTripCache(createMemoryAdapter());
  await cache.cacheTripDetails(17, 42, { id: 42, title: 'Trip A' });
  await cache.cacheTripDetails(18, 42, { id: 42, title: 'Trip B' });

  assert.equal((await cache.getTripDetails(17, 42)).title, 'Trip A');
  assert.equal((await cache.getTripDetails(18, 42)).title, 'Trip B');
});

test('trip overview lists are scoped to the authenticated user', async () => {
  const cache = createOfflineTripCache(createMemoryAdapter());
  await cache.cacheMyTrips(17, [{ id: 1, title: 'A' }]);
  await cache.cacheMyTrips(18, [{ id: 2, title: 'B' }]);

  assert.deepEqual(await cache.getMyTrips(17), [{ id: 1, title: 'A' }]);
  assert.deepEqual(await cache.getMyTrips(18), [{ id: 2, title: 'B' }]);
});

test('logout cleanup removes only the selected user cache', async () => {
  const adapter = createMemoryAdapter();
  const cache = createOfflineTripCache(adapter);
  await cache.cacheMyTrips(17, [{ id: 1 }]);
  await cache.cacheTripDetails(17, 1, { id: 1, title: 'A' });
  await cache.cacheMyTrips(18, [{ id: 2 }]);

  await cache.clearUser(17);

  assert.equal(await cache.getMyTrips(17), null);
  assert.equal(await cache.getTripDetails(17, 1), null);
  assert.deepEqual(await cache.getMyTrips(18), [{ id: 2 }]);
});

test('snapshot sanitizer removes live telemetry and SOS keys but preserves static trip fields', () => {
  const sanitized = sanitizeOfflineTripSnapshot({
    id: 42,
    title: 'Weekend trip',
    meeting_point_lat: 23.02,
    meeting_point_lng: 72.57,
    convoy_locations: [{ user_id: 3, latitude: 1, longitude: 2 }],
    telemetry: [{ latitude: 1, longitude: 2 }],
    sos_alerts: [{ id: 9, status: 'active' }],
    members: [{ user_id: 3, name: 'Member' }],
  });

  assert.deepEqual(sanitized, {
    id: 42,
    title: 'Weekend trip',
    meeting_point_lat: 23.02,
    meeting_point_lng: 72.57,
    members: [{ user_id: 3, name: 'Member' }],
  });
});

test('cache rejects snapshots without a user identity', async () => {
  const cache = createOfflineTripCache(createMemoryAdapter());
  await assert.rejects(cache.cacheMyTrips(null, []), /userId is required/);
});
