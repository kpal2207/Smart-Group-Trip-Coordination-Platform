import assert from 'node:assert/strict';
import test from 'node:test';
import { onlineManager, QueryClient, QueryObserver } from '@tanstack/react-query';
import { createOfflineTripCache } from './offlineTripCache.js';
import {
  offlineSnapshotQueryOptions,
  loadMyTripsSnapshot,
  loadTripDetailsSnapshot,
  loadTripPlanSnapshot,
  OfflineSnapshotUnavailableError,
} from './offlineTripQueries.js';

function memoryCache() {
  const records = new Map();
  return createOfflineTripCache({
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

test('offline plan restores the next stop only for the current identity', async () => {
  const cache = memoryCache();
  let active = '17';
  const args = { user: { id: 17 }, tripId: 42, cache, getActiveUserId: () => active };
  const response = { stops: [{ id: 5, title: 'Lunch' }], next_stop_id: 5 };
  const live = await loadTripPlanSnapshot({ ...args, isOnline: true, fetchPlan: async () => ({ data: response }) });
  assert.equal(live.offline, false);
  const offline = await loadTripPlanSnapshot({ ...args, isOnline: false, fetchPlan: () => assert.fail('Unexpected network request') });
  assert.deepEqual(offline, { ...response, savedAt: live.savedAt, offline: true });
  active = '18';
  await assert.rejects(loadTripPlanSnapshot({ ...args, isOnline: false }), OfflineSnapshotUnavailableError);
  assert.equal(await cache.getTripPlan(18, 42), null);
  active = '17';
  await assert.rejects(loadTripPlanSnapshot({ ...args, isOnline: true, fetchPlan: async () => {
    throw Object.assign(new Error('Membership revoked'), { response: { status: 404 } });
  } }), /Membership revoked/);
  assert.equal(await cache.getTripPlan(17, 42), null);
});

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


test('cold offline queries hydrate list and detail snapshots through TanStack Query', async () => {
  const cache = memoryCache();
  await cache.cacheMyTrips(17, [trip]);
  await cache.cacheTripDetails(17, trip.id, trip);
  const user = { id: 17, __offlineProfile: true };
  const scope = { user, cache, getActiveUserId: () => '17', isOnline: false };
  const noNetwork = async () => assert.fail('offline queries must use only local data');
  const client = new QueryClient();
  const wasOnline = onlineManager.isOnline();
  onlineManager.setOnline(false);
  const list = new QueryObserver(client, {
    ...offlineSnapshotQueryOptions,
    queryKey: ['myTrips', user.id],
    queryFn: ({ signal }) => loadMyTripsSnapshot({ ...scope, signal, fetchTrips: noNetwork }),
  });
  const details = new QueryObserver(client, {
    ...offlineSnapshotQueryOptions,
    queryKey: ['trip', trip.id, user.id],
    queryFn: ({ signal }) => loadTripDetailsSnapshot({ ...scope, signal, tripId: trip.id, fetchTrip: noNetwork }),
  });
  const unsubscribeList = list.subscribe(() => {});
  const unsubscribeDetails = details.subscribe(() => {});
  try {
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(list.getCurrentResult().data, { trips: [trip], offline: true });
    assert.deepEqual(details.getCurrentResult().data, { ...trip, __offlineSnapshot: true });
  } finally {
    unsubscribeList();
    unsubscribeDetails();
    client.clear();
    onlineManager.setOnline(wasOnline);
  }
});


for (const status of [403, 404]) {
  test(`an authoritative ${status} removes the saved trip and its offline overview entry`, async () => {
    const cache = memoryCache();
    const scope = { user: { id: 17 }, tripId: trip.id, cache, getActiveUserId: () => '17' };
    await cache.cacheMyTrips(17, [trip]);
    await cache.cacheTripDetails(17, trip.id, trip);
    await assert.rejects(
      loadTripDetailsSnapshot({
        ...scope,
        fetchTrip: async () => { throw { response: { status } }; },
      }),
      (error) => error?.response?.status === status,
    );
    assert.deepEqual(await cache.getMyTrips(17), []);
    await assert.rejects(loadTripDetailsSnapshot({ ...scope, isOnline: false }), OfflineSnapshotUnavailableError);
  });
}
