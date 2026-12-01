import assert from 'node:assert/strict';
import test from 'node:test';
import { createOfflineTripCache } from './offlineTripCache.js';
import {
  loadMyTripsSnapshot,
  loadTripDetailsSnapshot,
  OfflineSnapshotUnavailableError,
} from './offlineTripQueries.js';

function memoryCache() {
  const records = new Map();
  return createOfflineTripCache({
    async get(key) { return records.get(key)?.data ?? null; },
    async put(record) { records.set(record.key, record); },
    async deleteByUser(userId) {
      for (const [key, value] of records) {
        if (value.userId === String(userId)) records.delete(key);
      }
    },
  });
}

const trip = {
  id: 42,
  title: 'Weekend trip',
  description: 'Trip description',
  destination: 'Goa',
  start_date: '2026-12-10',
  end_date: '2026-12-12',
  host_id: 17,
  trip_code: 'ABC12345',
  created_at: '2026-12-01T10:00:00Z',
  meeting_point_name: 'Panaji',
  meeting_point_lat: 15.49,
  meeting_point_lng: 73.82,
  rsvp_deadline: null,
  trip_status: 'active',
  status: 'active',
};

test('offline overview hydrates the actual saved trip list without calling API', async () => {
  const cache = memoryCache();
  await cache.cacheMyTrips(17, [trip]);
  const result = await loadMyTripsSnapshot({
    user: { id: 17, __offlineProfile: true },
    fetchTrips: async () => assert.fail('offline identity must not call the API'),
    cache,
    getActiveUserId: () => '17',
    isOnline: false,
  });
  assert.equal(result.offline, true);
  assert.deepEqual(result.trips, [trip]);
});

test('offline details hydrates saved TripResponse and retains static meeting point coordinates', async () => {
  const cache = memoryCache();
  await cache.cacheTripDetails(17, 42, trip);
  const result = await loadTripDetailsSnapshot({
    user: { id: 17, __offlineProfile: true },
    tripId: 42,
    fetchTrip: async () => assert.fail('offline identity must not call the API'),
    cache,
    getActiveUserId: () => '17',
    isOnline: false,
  });
  assert.equal(result.__offlineSnapshot, true);
  assert.equal(result.meeting_point_lat, 15.49);
});

test('missing cache is not represented as an empty saved overview', async () => {
  const cache = memoryCache();
  await assert.rejects(
    loadMyTripsSnapshot({
      user: { id: 17, __offlineProfile: true },
      fetchTrips: async () => assert.fail('offline identity must not call the API'),
      cache,
      getActiveUserId: () => '17',
      isOnline: false,
    }),
    OfflineSnapshotUnavailableError
  );
});

test('authorization failure never falls back to stale private cached details', async () => {
  const cache = memoryCache();
  await cache.cacheTripDetails(17, 42, trip);
  await assert.rejects(
    loadTripDetailsSnapshot({
      user: { id: 17 },
      tripId: 42,
      fetchTrip: async () => { throw { response: { status: 401 } }; },
      cache,
      getActiveUserId: () => '17',
      isOnline: true,
    }),
    (error) => error?.response?.status === 401
  );
});

test('late response after account switch cannot repopulate previous user cache', async () => {
  const cache = memoryCache();
  await loadMyTripsSnapshot({
    user: { id: 17 },
    fetchTrips: async () => ({ data: [trip] }),
    cache,
    getActiveUserId: () => '18',
    isOnline: true,
  });
  assert.equal(await cache.getMyTrips(17), null);
});
