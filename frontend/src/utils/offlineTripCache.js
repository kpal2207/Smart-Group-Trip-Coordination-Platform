const DB_NAME = 'convoysync-private-trip-cache';
const DB_VERSION = 1;
const STORE_NAME = 'snapshots';
const LIST_RECORD_ID = '__my_trips__';

// Exact allowlist from backend/app/schemas/trip.py::TripResponse.
// Both GET /trips/ and GET /trips/{id} return this flat schema.
const TRIP_RESPONSE_FIELDS = new Set([
  'id', 'title', 'description', 'destination', 'start_date', 'end_date',
  'host_id', 'trip_code', 'created_at', 'meeting_point_name',
  'meeting_point_lat', 'meeting_point_lng', 'rsvp_deadline', 'trip_status', 'status',
]);

function requireIdentity(value, label) {
  if (value === undefined || value === null || String(value).trim() === '') {
    throw new TypeError(`${label} is required for an offline trip snapshot.`);
  }
  return String(value);
}

export function makeOfflineTripCacheKey(userId, kind, recordId) {
  const safeUserId = encodeURIComponent(requireIdentity(userId, 'userId'));
  const safeRecordId = encodeURIComponent(requireIdentity(recordId, 'recordId'));
  if (kind !== 'list' && kind !== 'trip') {
    throw new TypeError('Offline trip cache kind must be "list" or "trip".');
  }
  return `user:${safeUserId}:${kind}:${safeRecordId}`;
}

export function sanitizeOfflineTripSnapshot(value) {
  if (Array.isArray(value)) return value.map(sanitizeOfflineTripSnapshot).filter(Boolean);
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const safe = {};
  for (const field of TRIP_RESPONSE_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(value, field)) continue;
    const child = value[field];
    // TripResponse properties are scalar or null; nested objects/arrays are never persisted.
    if (child === null || ['string', 'number', 'boolean'].includes(typeof child)) safe[field] = child;
  }
  return safe;
}

/**
 * Cache facade with an injectable storage adapter. The adapter makes the
 * user-scope and cleanup behavior testable without a real browser IndexedDB.
 */
export function createOfflineTripCache(adapter) {
  if (!adapter || typeof adapter.get !== 'function' || typeof adapter.put !== 'function' || typeof adapter.deleteTrip !== 'function' || typeof adapter.deleteByUser !== 'function') {
    throw new TypeError('An offline trip cache storage adapter is required.');
  }

  return {
    async cacheMyTrips(userId, trips) {
      const safeUserId = requireIdentity(userId, 'userId');
      if (!Array.isArray(trips)) throw new TypeError('Trip overview cache must be an array.');
      const data = sanitizeOfflineTripSnapshot(trips);
      const visibleTripIds = new Set(data.filter((trip) => trip.id != null).map((trip) => String(trip.id)));
      await adapter.put({
        key: makeOfflineTripCacheKey(safeUserId, 'list', LIST_RECORD_ID),
        userId: safeUserId,
        kind: 'list',
        recordId: LIST_RECORD_ID,
        data,
        savedAt: Date.now(),
      }, visibleTripIds);
    },

    async getMyTrips(userId) {
      const safeUserId = requireIdentity(userId, 'userId');
      return adapter.get(makeOfflineTripCacheKey(safeUserId, 'list', LIST_RECORD_ID));
    },

    async cacheTripDetails(userId, tripId, trip) {
      const safeUserId = requireIdentity(userId, 'userId');
      const safeTripId = requireIdentity(tripId, 'tripId');
      if (!trip || typeof trip !== 'object' || Array.isArray(trip)) {
        throw new TypeError('Trip details cache must be an object.');
      }
      await adapter.put({
        key: makeOfflineTripCacheKey(safeUserId, 'trip', safeTripId),
        userId: safeUserId,
        kind: 'trip',
        recordId: safeTripId,
        data: sanitizeOfflineTripSnapshot(trip),
        savedAt: Date.now(),
      });
    },

    async getTripDetails(userId, tripId) {
      const safeUserId = requireIdentity(userId, 'userId');
      const safeTripId = requireIdentity(tripId, 'tripId');
      return adapter.get(makeOfflineTripCacheKey(safeUserId, 'trip', safeTripId));
    },

    async deleteTripDetails(userId, tripId) {
      const safeTripId = requireIdentity(tripId, 'tripId');
      await adapter.deleteTrip(
        makeOfflineTripCacheKey(userId, 'trip', safeTripId),
        makeOfflineTripCacheKey(userId, 'list', LIST_RECORD_ID),
        safeTripId,
      );
    },

    async clearUser(userId) {
      const safeUserId = requireIdentity(userId, 'userId');
      await adapter.deleteByUser(safeUserId);
    },
  };
}

function openDatabase(indexedDBImpl) {
  return new Promise((resolve, reject) => {
    const request = indexedDBImpl.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Unable to open offline trip cache.'));
    request.onblocked = () => reject(new Error('Offline trip cache database upgrade is blocked.'));
  });
}

function createIndexedDbAdapter(indexedDBImpl = globalThis.indexedDB) {
  let databasePromise;
  const getDatabase = () => {
    if (!indexedDBImpl) throw new Error('IndexedDB is not available in this browser.');
    databasePromise ||= openDatabase(indexedDBImpl);
    return databasePromise;
  };

  function deleteMatching(store, matches) {
    const request = store.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      if (matches(cursor.value)) cursor.delete();
      cursor.continue();
    };
  }

  async function writeSnapshots(update) {
    const db = await getDatabase();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite');
      update(transaction.objectStore(STORE_NAME));
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error || new Error('Offline trip cache update was aborted.'));
    });
  }

  return {
    async get(key) {
      const db = await getDatabase();
      return new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, 'readonly');
        const request = transaction.objectStore(STORE_NAME).get(key);
        request.onsuccess = () => resolve(request.result?.data ?? null);
        request.onerror = () => reject(request.error || new Error('Unable to read offline trip snapshot.'));
        transaction.onerror = () => reject(transaction.error || new Error('Offline trip cache read failed.'));
      });
    },

    async put(record, visibleTripIds = null) {
      await writeSnapshots((store) => {
        store.put(record);
        if (visibleTripIds) {
          deleteMatching(store, (snapshot) =>
            snapshot.userId === record.userId &&
            snapshot.kind === 'trip' &&
            !visibleTripIds.has(snapshot.recordId)
          );
        }
      });
    },

    async deleteTrip(key, listKey, tripId) {
      await writeSnapshots((store) => {
        store.delete(key);
        const request = store.get(listKey);
        request.onsuccess = () => {
          const list = request.result;
          if (!list) return;
          list.data = list.data.filter((trip) => String(trip.id) !== tripId);
          store.put(list);
        };
      });
    },

    async deleteByUser(userId) {
      await writeSnapshots((store) =>
        deleteMatching(store, (snapshot) => snapshot.userId === userId)
      );
    },
  };
}

export const offlineTripCache = createOfflineTripCache(createIndexedDbAdapter());
