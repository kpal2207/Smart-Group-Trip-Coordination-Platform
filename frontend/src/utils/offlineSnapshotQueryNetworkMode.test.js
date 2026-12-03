import assert from 'node:assert/strict';
import test from 'node:test';
import { QueryClient, onlineManager } from '@tanstack/react-query';
import { createOfflineTripCache } from './offlineTripCache.js';
import {
  loadMyTripsSnapshot,
  loadTripDetailsSnapshot,
  OFFLINE_SNAPSHOT_QUERY_NETWORK_MODE,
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
  destination: 'Goa',
  host_id: 17,
  meeting_point_name: 'Panaji',
  meeting_point_lat: 15.49,
  meeting_point_lng: 73.82,
  status: 'active',
};

async function withBrowserOffline(run) {
  const wasOnline = onlineManager.isOnline();
  onlineManager.setOnline(false);
  try {
    return await run();
  } finally {
    onlineManager.setOnline(wasOnline ?? true);
  }
}

test('cold My Trips query reads IndexedDB snapshot while offline with an empty QueryClient cache', async () => {
  await withBrowserOffline(async () => {
    const cache = memoryCache();
    await cache.cacheMyTrips(17, [trip]);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    assert.equal(queryClient.getQueryCache().getAll().length, 0);

    const result = await queryClient.fetchQuery({
      queryKey: ['myTrips', 17],
      networkMode: OFFLINE_SNAPSHOT_QUERY_NETWORK_MODE,
      queryFn: () => loadMyTripsSnapshot({
        user: { id: 17 },
        fetchTrips: async () => assert.fail('offline query must not call the API'),
        cache,
        getActiveUserId: () => '17',
        isOnline: false,
      }),
    });

    assert.equal(result.offline, true);
    assert.deepEqual(result.trips, [trip]);
    queryClient.clear();
  });
});

test('cold Trip Details query reads the saved trip while offline with an empty QueryClient cache', async () => {
  await withBrowserOffline(async () => {
    const cache = memoryCache();
    await cache.cacheTripDetails(17, 42, trip);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    assert.equal(queryClient.getQueryCache().getAll().length, 0);

    const result = await queryClient.fetchQuery({
      queryKey: ['trip', 42, 17],
      networkMode: OFFLINE_SNAPSHOT_QUERY_NETWORK_MODE,
      queryFn: () => loadTripDetailsSnapshot({
        user: { id: 17 },
        tripId: 42,
        fetchTrip: async () => assert.fail('offline query must not call the API'),
        cache,
        getActiveUserId: () => '17',
        isOnline: false,
      }),
    });

    assert.equal(result.__offlineSnapshot, true);
    assert.equal(result.meeting_point_lat, 15.49);
    queryClient.clear();
  });
});
