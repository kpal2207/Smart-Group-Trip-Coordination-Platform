// Snapshot queries can read IndexedDB when TanStack Query is offline.
export const offlineSnapshotQueryOptions = { networkMode: 'always' };

export const ACTIVE_USER_STORAGE_KEY = 'convoysync:active-user-id';

export class OfflineSnapshotUnavailableError extends Error {
  constructor(message) {
    super(message);
    this.name = 'OfflineSnapshotUnavailableError';
  }
}

function isCancelled(error, signal) {
  return Boolean(
    signal?.aborted ||
    error?.name === 'CanceledError' ||
    error?.code === 'ERR_CANCELED' ||
    error?.name === 'AbortError'
  );
}

function assertNotCancelled(signal) {
  if (signal?.aborted) {
    const error = new Error('Request cancelled because the authenticated account changed.');
    error.name = 'AbortError';
    throw error;
  }
}

function ownerIsCurrent(user, getActiveUserId, signal) {
  return Boolean(
    !signal?.aborted &&
    user?.id != null &&
    String(getActiveUserId?.() ?? '') === String(user.id)
  );
}

function mayUseCacheAfterFailure(error, signal) {
  if (isCancelled(error, signal)) return false;
  // A 401/403/404 is an authorization/visibility result, not an offline failure.
  return !(error?.response && error.response.status < 500);
}

async function saveOverviewIfCurrent({ user, trips, cache, getActiveUserId, signal }) {
  if (!ownerIsCurrent(user, getActiveUserId, signal)) return;
  try {
    await cache.cacheMyTrips(user.id, trips);
  } catch (error) {
    // IndexedDB write failure must not break an otherwise successful online view.
    console.warn('Could not save offline trip overview:', error);
  }
}

async function saveDetailsIfCurrent({ user, tripId, trip, cache, getActiveUserId, signal }) {
  if (!ownerIsCurrent(user, getActiveUserId, signal)) return;
  try {
    await cache.cacheTripDetails(user.id, tripId, trip);
  } catch (error) {
    console.warn('Could not save offline trip details:', error);
  }
}

export async function loadMyTripsSnapshot({
  user,
  fetchTrips,
  cache,
  getActiveUserId,
  signal,
  isOnline = true,
}) {
  if (user?.id == null) throw new TypeError('An authenticated user is required.');
  assertNotCancelled(signal);

  const readOffline = async () => {
    const savedTrips = await cache.getMyTrips(user.id);
    assertNotCancelled(signal);
    // An empty array is a valid saved snapshot; null means there is no snapshot.
    if (Array.isArray(savedTrips)) return { trips: savedTrips, offline: true };
    throw new OfflineSnapshotUnavailableError(
      'No saved offline trip overview is available for this account.'
    );
  };

  if (user.__offlineProfile || !isOnline) return readOffline();

  try {
    const response = await fetchTrips({ signal });
    assertNotCancelled(signal);
    if (!Array.isArray(response?.data)) {
      throw new TypeError('Trip overview API returned an invalid response.');
    }
    await saveOverviewIfCurrent({ user, trips: response.data, cache, getActiveUserId, signal });
    return { trips: response.data, offline: false };
  } catch (error) {
    if (!mayUseCacheAfterFailure(error, signal)) throw error;
    return readOffline();
  }
}

export async function loadTripDetailsSnapshot({
  user,
  tripId,
  fetchTrip,
  cache,
  getActiveUserId,
  signal,
  isOnline = true,
}) {
  if (user?.id == null) throw new TypeError('An authenticated user is required.');
  if (tripId == null || String(tripId).trim() === '') throw new TypeError('A trip ID is required.');
  assertNotCancelled(signal);

  const readOffline = async () => {
    const savedTrip = await cache.getTripDetails(user.id, tripId);
    assertNotCancelled(signal);
    if (savedTrip && typeof savedTrip === 'object') {
      return { ...savedTrip, __offlineSnapshot: true };
    }
    throw new OfflineSnapshotUnavailableError(
      'No saved offline copy of this trip is available for this account.'
    );
  };

  if (user.__offlineProfile || !isOnline) return readOffline();

  try {
    const response = await fetchTrip(tripId, { signal });
    assertNotCancelled(signal);
    if (!response?.data || typeof response.data !== 'object' || Array.isArray(response.data)) {
      throw new TypeError('Trip details API returned an invalid response.');
    }
    await saveDetailsIfCurrent({
      user,
      tripId,
      trip: response.data,
      cache,
      getActiveUserId,
      signal,
    });
    return response.data;
  } catch (error) {
    const status = error?.response?.status;
    if ((status === 403 || status === 404) && ownerIsCurrent(user, getActiveUserId, signal)) {
      await cache.deleteTripDetails(user.id, tripId);
    }
    if (!mayUseCacheAfterFailure(error, signal)) throw error;
    return readOffline();
  }
}

export async function loadTripPlanSnapshot({ user, tripId, fetchPlan, cache, getActiveUserId, signal, isOnline }) {
  const isCurrent = () => ownerIsCurrent(user, getActiveUserId, signal);
  const readOffline = async () => {
    const saved = isCurrent() ? await cache.getTripPlan(user.id, tripId) : null;
    assertNotCancelled(signal);
    if (!saved || !isCurrent()) {
      throw new OfflineSnapshotUnavailableError('No saved itinerary is available. Open Plan while connected to save a copy.');
    }
    return { ...saved, offline: true };
  };
  assertNotCancelled(signal);
  if (user.__offlineProfile || !isOnline) return readOffline();

  try {
    const { data } = await fetchPlan(tripId, { signal });
    assertNotCancelled(signal);
    if (!Array.isArray(data?.stops)) throw new TypeError('Itinerary API returned an invalid response.');
    const snapshot = { stops: data.stops, next_stop_id: data.next_stop_id, savedAt: Date.now() };
    if (isCurrent()) {
      try {
        await cache.cacheTripPlan(user.id, tripId, snapshot, isCurrent);
      } catch (error) {
        console.warn('Could not save offline itinerary:', error);
      }
    }
    assertNotCancelled(signal);
    return { ...snapshot, offline: false };
  } catch (error) {
    const status = error?.response?.status;
    if ((status === 403 || status === 404) && isCurrent()) await cache.deleteTripDetails(user.id, tripId);
    if (!mayUseCacheAfterFailure(error, signal)) throw error;
    return readOffline();
  }
}
