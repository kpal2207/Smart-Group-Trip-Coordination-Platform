/**
 * App-level GPS sharing session.
 *
 * Sharing used to live inside the Live Convoy component, so switching trip
 * tabs unmounted it and silently stopped the geolocation watch. This session
 * is owned by a provider above the router instead: it holds at most one
 * watcher for at most one trip, survives navigation, and stops only when the
 * user turns it off, signs out, the trip ends, or the server refuses access.
 *
 * The browser never broadcasts locations itself. Each accepted fix is POSTed
 * to the backend, which stores it and publishes the (Ghost-Mode-masked) ping
 * to trip members on the receive-only Realtime channel.
 *
 * Browsers throttle or suspend geolocation in background tabs and on locked
 * phones, so "sharing" means "while this page is open and allowed to run".
 */
import { createGpsSubmissionThrottle, createGpsTelemetryPublisher } from './gpsTelemetry.js';

export const SHARING_STATUS = Object.freeze({
  OFF: 'off',
  STARTING: 'starting', // watching, no fix yet
  LIVE: 'live',
  WEAK: 'weak', // watching, but the device reported a timeout or no position
  DENIED: 'denied', // permission refused; the user must change browser settings
  UNSUPPORTED: 'unsupported',
  ENDED: 'ended', // the trip ended; the server no longer accepts pings
  REVOKED: 'revoked', // not a member any more, or signed out
});

const ACTIVE_STATUSES = new Set([SHARING_STATUS.STARTING, SHARING_STATUS.LIVE, SHARING_STATUS.WEAK]);

export const isSharingActive = (status) => ACTIVE_STATUSES.has(status);

/** A fix older than this is shown as stale even though the watch is running. */
export const FIX_STALE_AFTER_MS = 60_000;

export const WATCH_OPTIONS = Object.freeze({ enableHighAccuracy: true, timeout: 20_000, maximumAge: 5_000 });

export function isFixStale(fix, now = Date.now(), staleAfterMs = FIX_STALE_AFTER_MS) {
  if (fix?.capturedAt == null) return true;
  return now - fix.capturedAt > staleAfterMs;
}

/** Turn a GeolocationPosition into the telemetry body the backend accepts. */
export function buildTelemetryPing(position, ghostMode, now = Date.now()) {
  const { latitude, longitude, speed, heading } = position.coords;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  const speedKmh = Number.isFinite(speed) ? Math.max(0, speed * 3.6) : null;
  return {
    latitude: Number(latitude.toFixed(6)),
    longitude: Number(longitude.toFixed(6)),
    speed_kmh: speedKmh == null ? 0 : Number(speedKmh.toFixed(1)),
    heading: Number.isFinite(heading) ? Number(heading.toFixed(1)) : null,
    is_ghost_mode: Boolean(ghostMode),
    recorded_at: new Date(now).toISOString(),
  };
}

/** How a failed telemetry POST should affect the session. */
export function classifySubmitError(error) {
  const status = error?.response?.status;
  const detail = String(error?.response?.data?.detail || '').toLowerCase();
  if (status === 409 || (status === 400 && detail.includes('ended'))) return SHARING_STATUS.ENDED;
  if (status === 401 || status === 403 || status === 404) return SHARING_STATUS.REVOKED;
  return null; // network or server hiccup: keep watching and retry on the next fix
}

/**
 * @param {object} deps
 * @param {Geolocation | undefined} deps.geolocation navigator.geolocation
 * @param {(tripId: number|string, ping: object) => Promise<unknown>} deps.submitPing
 * @param {(state: object) => void} [deps.onChange]
 * @param {() => number} [deps.now]
 */
export function createLocationSharingSession({ geolocation, submitPing, onChange = () => {}, now = () => Date.now() }) {
  const throttle = createGpsSubmissionThrottle();
  const publisher = createGpsTelemetryPublisher();
  let watchId = null;
  let generation = 0;
  let lastSentAt = -1;
  let state = {
    tripId: null,
    status: SHARING_STATUS.OFF,
    ghostMode: false,
    lastFix: null,
    lastSyncedAt: null,
    syncError: false,
    positionError: null,
  };

  const emit = (patch) => {
    state = { ...state, ...patch };
    onChange(state);
  };

  const clearWatch = () => {
    generation += 1;
    publisher.invalidate();
    throttle.reset();
    if (watchId !== null) {
      geolocation?.clearWatch(watchId);
      watchId = null;
    }
  };

  const submit = (ping, { immediate = false } = {}) => {
    if (!isSharingActive(state.status)) return;
    if (!throttle.shouldSubmit(ping.speed_kmh, { immediate })) return;
    const tripId = state.tripId;
    const watchGeneration = generation;
    // Order updates independently of the fix timestamp so Ghost Mode can
    // resend the same fix with a newer privacy setting.
    lastSentAt = Math.max(now(), lastSentAt + 1);
    const update = { ...ping, client_sent_at: new Date(lastSentAt).toISOString() };
    void publisher.publish({
      persist: () => submitPing(tripId, update),
      canBroadcast: () => true,
      broadcast: () => {
        if (watchGeneration === generation) emit({ lastSyncedAt: now(), syncError: false });
      },
      onPersistenceError: (error) => {
        if (watchGeneration !== generation) return;
        const terminal = classifySubmitError(error);
        if (terminal) stop(terminal);
        else emit({ syncError: true });
      },
    });
  };

  function start(tripId, { ghostMode = state.ghostMode } = {}) {
    if (tripId == null) return false;
    if (isSharingActive(state.status) && String(state.tripId) === String(tripId)) {
      if (Boolean(ghostMode) !== state.ghostMode) setGhostMode(ghostMode);
      return false; // already sharing this trip: never start a second watcher
    }
    clearWatch();
    if (!geolocation?.watchPosition) {
      emit({ tripId, status: SHARING_STATUS.UNSUPPORTED, lastFix: null });
      return false;
    }
    const watchGeneration = generation;
    emit({
      tripId, status: SHARING_STATUS.STARTING, ghostMode: Boolean(ghostMode),
      lastFix: null, lastSyncedAt: null, syncError: false, positionError: null,
    });
    watchId = geolocation.watchPosition(
      (position) => {
        if (watchGeneration !== generation) return;
        const receivedAt = now();
        const capturedAt = position.timestamp;
        if (!Number.isFinite(capturedAt) || capturedAt > receivedAt || isFixStale({ capturedAt }, receivedAt)) return;
        const ping = buildTelemetryPing(position, state.ghostMode, capturedAt);
        if (!ping) return;
        emit({
          status: SHARING_STATUS.LIVE,
          positionError: null,
          lastFix: { ...ping, accuracy: position.coords.accuracy ?? null, capturedAt },
        });
        submit(ping);
      },
      (error) => {
        if (watchGeneration !== generation) return;
        if (error?.code === 1) {
          stop(SHARING_STATUS.DENIED);
          return;
        }
        // Timeouts and "position unavailable" are transient; the watch keeps running.
        emit({ status: SHARING_STATUS.WEAK, positionError: error?.code === 3 ? 'timeout' : 'unavailable' });
      },
      WATCH_OPTIONS,
    );
    return true;
  }

  function stop(status = SHARING_STATUS.OFF) {
    const wasActive = watchId !== null || isSharingActive(state.status);
    clearWatch();
    if (!wasActive && state.status === status) return;
    emit({ status, lastFix: null, syncError: false, positionError: null });
  }

  /** Ghost Mode is a preference: it never starts or stops sharing. */
  function setGhostMode(enabled) {
    const next = Boolean(enabled);
    if (next === state.ghostMode) return;
    // Ignore old callbacks. The server rejects updates that arrive out of order.
    publisher.invalidate();
    emit({ ghostMode: next });
    if (isSharingActive(state.status) && state.lastFix && (next || !isFixStale(state.lastFix, now()))) {
      const { accuracy: _accuracy, capturedAt: _capturedAt, ...ping } = state.lastFix;
      submit({ ...ping, is_ghost_mode: next }, { immediate: true });
    }
  }

  /** After the tab returns to the foreground or the network reconnects, send the next fix at once. */
  function resume() {
    if (isSharingActive(state.status)) throttle.reset();
  }

  return {
    start,
    stop,
    setGhostMode,
    resume,
    getState: () => state,
    hasActiveWatch: () => watchId !== null,
  };
}
