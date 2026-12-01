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
  if (!adapter || typeof adapter.get !== 'function' || typeof adapter.put !== 'function' || typeof adapter.deleteByUser !== 'function') {
    throw new TypeError('An offline trip cache storage adapter is required.');
  }

  return {
    async cacheMyTrips(userId, trips) {
      const safeUserId = requireIdentity(userId, 'userId');
      if (!Array.isArray(trips)) throw new TypeError('Trip overview cache must be an array.');
      await adapter.put({
        key: makeOfflineTripCacheKey(safeUserId, 'list', LIST_RECORD_ID),
        userId: safeUserId,
        kind: 'list',
        recordId: LIST_RECORD_ID,
        data: sanitizeOfflineTripSnapshot(trips),
        savedAt: Date.now(),
      });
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

    async put(record) {
      const db = await getDatabase();
      return new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, 'readwrite');
        transaction.objectStore(STORE_NAME).put(record);
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error || new Error('Unable to save offline trip snapshot.'));
        transaction.onabort = () => reject(transaction.error || new Error('Offline trip cache write was aborted.'));
      });
    },

    async deleteByUser(userId) {
      const db = await getDatabase();
      return new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, 'readwrite');
        const store = transaction.objectStore(STORE_NAME);
        const cursorRequest = store.openCursor();
        cursorRequest.onsuccess = () => {
          const cursor = cursorRequest.result;
          if (!cursor) return;
          if (String(cursor.value.userId) === String(userId)) cursor.delete();
          cursor.continue();
        };
        cursorRequest.onerror = () => reject(cursorRequest.error || new Error('Unable to clear user trip snapshots.'));
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error || new Error('Offline trip cache cleanup failed.'));
        transaction.onabort = () => reject(transaction.error || new Error('Offline trip cache cleanup was aborted.'));
      });
    },
  };
}

export const offlineTripCache = createOfflineTripCache(createIndexedDbAdapter());
