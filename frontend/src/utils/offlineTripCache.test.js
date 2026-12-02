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
    async put(record, visibleTripIds) {
      records.set(record.key, record);
      if (visibleTripIds) {
        for (const [key, snapshot] of records) {
          if (snapshot.userId === record.userId && snapshot.kind !== 'list' && !visibleTripIds.has(snapshot.recordId)) {
            records.delete(key);
          }
        }
      }
    },
    async deleteTrip(key, listKey, tripId, planKey) {
      records.delete(key);
      records.delete(planKey);
      const list = records.get(listKey);
      if (list) list.data = list.data.filter((trip) => String(trip.id) !== tripId);
    },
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

test('plan snapshots exclude unexpected data and follow trip eviction and sign-out', async () => {
  const cache = createOfflineTripCache(createMemoryAdapter());
  const plan = { stops: [{ id: 9, title: 'Fuel stop', token: 'exclude', convoy: [] }], next_stop_id: 9, savedAt: 123 };
  await cache.cacheTripPlan(17, 42, plan);
  await cache.cacheTripPlan(18, 42, { ...plan, stops: [] });
  assert.deepEqual(await cache.getTripPlan(17, 42), {
    stops: [{ id: 9, title: 'Fuel stop' }], next_stop_id: 9, savedAt: 123,
  });
  assert.equal(await cache.getTripPlan(19, 42), null);
  await cache.cacheMyTrips(17, []);
  assert.equal(await cache.getTripPlan(17, 42), null);
  assert.notEqual(await cache.getTripPlan(18, 42), null);
  await cache.cacheTripPlan(17, 42, plan);
  await cache.deleteTripDetails(17, 42);
  assert.equal(await cache.getTripPlan(17, 42), null);
  await cache.clearUser(18);
  assert.equal(await cache.getTripPlan(18, 42), null);
});

test('TripResponse allowlist preserves static meeting-point coordinates and excludes nested live data', () => {
  const sanitized = sanitizeOfflineTripSnapshot({
    id: 42, title: 'Weekend trip', description: 'A calm weekend', destination: 'Goa',
    start_date: '2026-12-10', end_date: '2026-12-12', host_id: 7,
    trip_code: 'ABC12345', created_at: '2026-12-01T10:00:00Z',
    meeting_point_name: 'Panaji', meeting_point_lat: 15.4909, meeting_point_lng: 73.8278,
    rsvp_deadline: null, trip_status: 'active', status: 'active',
    live_position: { latitude: 1, longitude: 2 },
    member_locations: [{ user_id: 3, lat: 1, lng: 2 }],
    sos_alerts: [{ id: 9, status: 'active' }],
    arbitraryNested: { innocentName: true, gps: { lat: 1, lng: 2 } },
    currentLocation: { x: 1, y: 2 }, latitude: 1, longitude: 2,
  });
  assert.deepEqual(sanitized, {
    id: 42, title: 'Weekend trip', description: 'A calm weekend', destination: 'Goa',
    start_date: '2026-12-10', end_date: '2026-12-12', host_id: 7,
    trip_code: 'ABC12345', created_at: '2026-12-01T10:00:00Z',
    meeting_point_name: 'Panaji', meeting_point_lat: 15.4909, meeting_point_lng: 73.8278,
    rsvp_deadline: null, trip_status: 'active', status: 'active',
  });
});

test('array snapshots apply the allowlist independently to every trip record', () => {
  assert.deepEqual(sanitizeOfflineTripSnapshot([
    { id: 1, title: 'First', telemetryData: { points: [1, 2] } },
    { id: 2, title: 'Second', sosPayload: { active: true } },
  ]), [{ id: 1, title: 'First' }, { id: 2, title: 'Second' }]);
});

test('cache rejects snapshots without a user identity', async () => {
  const cache = createOfflineTripCache(createMemoryAdapter());
  await assert.rejects(cache.cacheMyTrips(null, []), /userId is required/);
});


test('refreshing the overview prunes only trips missing from that account', async () => {
  const cache = createOfflineTripCache(createMemoryAdapter());
  await cache.cacheTripDetails(17, 1, { id: 1 });
  await cache.cacheTripDetails(17, 2, { id: 2 });
  await cache.cacheTripDetails(18, 2, { id: 2 });

  await cache.cacheMyTrips(17, [{ id: 1 }]);

  assert.deepEqual(await cache.getMyTrips(17), [{ id: 1 }]);
  assert.deepEqual(await cache.getTripDetails(17, 1), { id: 1 });
  assert.equal(await cache.getTripDetails(17, 2), null);
  assert.deepEqual(await cache.getTripDetails(18, 2), { id: 2 });
});
