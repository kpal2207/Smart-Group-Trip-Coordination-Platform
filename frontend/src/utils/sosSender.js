/**
 * Pure utilities for Sprint 4 SOS sender trigger timing, siren feedback,
 * server-confirmed Supabase Realtime dispatch, and offline SMS fallback.
 *
 * Kept free of React imports so timer state transitions and draft formatting
 * can be unit-tested deterministically with `node --test`.
 */

import { DEFAULT_STALE_AFTER_MS, getMemberLocationStatus } from './geolocation.js';

export const SOS_HOLD_DURATION_MS = 2000;
export const SOS_CANCEL_WINDOW_MS = 5000;
export const SOS_GPS_MAX_AGE_MS = DEFAULT_STALE_AFTER_MS;
export const SOS_CHANNEL_PREFIX = 'sos-alerts:';

export const SOS_REALTIME_EVENTS = {
  TRIGGERED: 'sos_triggered',
  ACKNOWLEDGED: 'sos_acknowledged',
  CANCELLED: 'sos_cancelled',
  RESOLVED: 'sos_resolved',
};

export function getSosChannelTopic(tripId) {
  return `${SOS_CHANNEL_PREFIX}${tripId}`;
}

export function buildSosChannelConfig() {
  return {
    config: {
      private: true,
      broadcast: { ack: true, self: false },
    },
  };
}

/**
 * Shared postgres_changes filter config for access-controlled SOS table updates.
 */
export function buildSosPostgresChangesConfig(tripId) {
  return {
    event: '*',
    schema: 'public',
    table: 'sos_alerts',
    filter: `trip_id=eq.${tripId}`,
  };
}

/**
 * Formats sender confirmation copy strictly reflecting what is verified:
 * API persistence vs server Realtime acknowledgement (without claiming member receipt).
 */
export function formatSosDispatchFeedback(alertId, broadcastAcknowledged) {
  return broadcastAcknowledged
    ? `SOS #${alertId} saved. Live broadcast acknowledged by server.`
    : `SOS #${alertId} saved. Live broadcast failed or was skipped — active alerts will refresh on sync.`;
}

/**
 * Validates coordinates for SOS dispatch/SMS without inventing defaults or
 * allowing out-of-range / Null Island (0, 0) placeholders.
 */
export function extractSosCoordinates(location) {
  if (!location || typeof location !== 'object') return null;

  const latRaw = location.latitude ?? location.lat;
  const lngRaw = location.longitude ?? location.lng ?? location.lon;
  if (latRaw === null || latRaw === undefined || latRaw === '') return null;
  if (lngRaw === null || lngRaw === undefined || lngRaw === '') return null;

  const latitude = Number(latRaw);
  const longitude = Number(lngRaw);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
  if (latitude === 0 && longitude === 0) return null;

  return {
    latitude: Number(latitude.toFixed(6)),
    longitude: Number(longitude.toFixed(6)),
  };
}

/**
 * Extracts SOS coordinates ONLY when the GPS fix is fresh (non-expired).
 * Reuses `getMemberLocationStatus` / `DEFAULT_STALE_AFTER_MS` from `geolocation.js`.
 * Rejects missing timestamps, invalid timestamps, and stale/expired fixes.
 */
export function extractFreshSosCoordinates(
  location,
  { now = Date.now(), maxAgeMs = SOS_GPS_MAX_AGE_MS } = {}
) {
  const coords = extractSosCoordinates(location);
  if (!coords) return null;

  const rawTimestamp =
    location.recorded_at ??
    location.timestamp ??
    location.captured_at ??
    location.capturedAt ??
    null;

  if (!rawTimestamp) return null;

  const recordedMs = new Date(rawTimestamp).getTime();
  const nowMs = new Date(now).getTime();
  if (Number.isNaN(recordedMs) || Number.isNaN(nowMs)) return null;

  const ageMs = nowMs - recordedMs;
  if (ageMs > maxAgeMs) return null;

  const status = getMemberLocationStatus(
    {
      latitude: coords.latitude,
      longitude: coords.longitude,
      recorded_at: new Date(recordedMs).toISOString(),
      is_ghost_mode: false,
    },
    nowMs
  );
  if (status !== 'fresh') return null;

  return {
    ...coords,
    recorded_at: new Date(recordedMs).toISOString(),
  };
}

/**
 * Builds an SMS draft from GPS candidates revalidated at the moment the
 * caller performs an action (for example, opening the SMS application).
 * Stale cached fixes are deliberately discarded instead of being reused.
 */
export function buildFreshSosSmsDraft({
  locations = [],
  now = Date.now(),
  ...draftOptions
} = {}) {
  const candidates = Array.isArray(locations) ? locations : [locations];
  const freshLocation = candidates
    .map((location) => extractFreshSosCoordinates(location, { now }))
    .find(Boolean) || null;

  return {
    ...buildSosSmsDraft({ ...draftOptions, location: freshLocation, now }),
    location: freshLocation,
  };
}

/**
 * Builds an offline-ready emergency SMS message and `sms:` URI containing
 * verified GPS coordinates when available.
 */
export function buildSosSmsDraft({
  tripId = null,
  tripTitle = '',
  senderName = '',
  latitude = null,
  longitude = null,
  recordedAt = null,
  location = null,
  now = Date.now(),
  maxAgeMs = SOS_GPS_MAX_AGE_MS,
  message = '',
} = {}) {
  let coords = null;
  if (location && typeof location === 'object') {
    coords = extractFreshSosCoordinates(location, { now, maxAgeMs });
  } else if (recordedAt != null) {
    coords = extractFreshSosCoordinates(
      { latitude, longitude, recorded_at: recordedAt },
      { now, maxAgeMs }
    );
  } else {
    coords = extractSosCoordinates({ latitude, longitude });
  }
  const formattedCoordinates = coords
    ? `${coords.latitude.toFixed(5)}, ${coords.longitude.toFixed(5)}`
    : null;

  const titleLabel = (typeof tripTitle === 'string' && tripTitle.trim()) || (tripId ? `Trip #${tripId}` : 'Group Trip');
  const who = (typeof senderName === 'string' && senderName.trim()) || 'Trip Member';
  const customNote = typeof message === 'string' && message.trim() ? message.trim() : null;

  const lines = [
    `EMERGENCY SOS — ${titleLabel}`,
    `From: ${who}`,
    customNote ? `Message: ${customNote}` : 'Message: Need immediate assistance.',
    coords
      ? `GPS: ${formattedCoordinates} (https://maps.google.com/?q=${coords.latitude.toFixed(5)},${coords.longitude.toFixed(5)})`
      : 'GPS: Coordinates unavailable (no active GPS fix).',
  ];

  const body = lines.join('\n');
  return {
    body,
    smsUri: `sms:?body=${encodeURIComponent(body)}`,
    hasCoordinates: Boolean(coords),
    formattedCoordinates,
  };
}

/**
 * Syncs the authenticated Supabase JWT onto the Realtime websocket client so
 * private channel RLS authorization (`realtime.messages`) receives user identity.
 */
export async function syncRealtimeAuthFromSupabase(supabaseClient, tokenOverride = null) {
  if (!supabaseClient?.realtime?.setAuth) return false;
  try {
    let token = tokenOverride;
    if (!token && supabaseClient.auth?.getSession) {
      const { data } = await supabaseClient.auth.getSession();
      token = data?.session?.access_token ?? null;
    }
    if (!token) return false;
    await supabaseClient.realtime.setAuth(token);
    return true;
  } catch {
    return false;
  }
}

/**
 * Publishes a minimal SOS lifecycle signal (alert ID and event type only — never
 * GPS coordinates or notes) over a private Supabase Realtime channel.
 * Resolves true ONLY when Supabase confirms delivery (`'ok'`).
 */
export async function publishSosRealtimeEvent(channel, event, alert, isRealtimeConnected = false) {
  if (!channel || !isRealtimeConnected || !alert || alert.id == null || !event) {
    return false;
  }
  try {
    const result = await channel.send({
      type: 'broadcast',
      event,
      payload: {
        alert_id: alert.id,
        event,
      },
    });
    return result === 'ok';
  } catch {
    return false;
  }
}

/**
 * Persists an SOS alert to the backend BEFORE broadcasting over Supabase Realtime
 * so rejected or offline attempts never emit phantom alerts to peers.
 */
export async function dispatchServerConfirmedSos({
  tripId,
  payload = {},
  submitSosApi,
  channel = null,
  isRealtimeConnected = false,
}) {
  if (typeof submitSosApi !== 'function') {
    throw new Error('submitSosApi must be a function');
  }

  const response = await submitSosApi(tripId, payload);
  const savedAlert = response?.data ?? response;
  if (!savedAlert || savedAlert.id == null) {
    throw new Error('Backend did not return a valid SOS alert record.');
  }

  const broadcastConfirmed = await publishSosRealtimeEvent(
    channel,
    SOS_REALTIME_EVENTS.TRIGGERED,
    savedAlert,
    isRealtimeConnected
  );

  return { alert: savedAlert, broadcastConfirmed };
}

const VALID_SOS_EVENTS = new Set(Object.values(SOS_REALTIME_EVENTS));

/**
 * Handles a minimal private broadcast event (`{ alert_id, event }`) by fetching
 * full alert details from the authorized backend SOS API.
 */
export async function handlePrivateSosBroadcast({
  tripId,
  payload,
  fetchActiveSosApi,
}) {
  if (
    !payload ||
    payload.alert_id == null ||
    !VALID_SOS_EVENTS.has(payload.event) ||
    typeof fetchActiveSosApi !== 'function'
  ) {
    return { fetched: false, alerts: null };
  }
  const response = await fetchActiveSosApi(tripId);
  const alerts = Array.isArray(response?.data) ? response.data : [];
  return { fetched: true, alerts };
}

/**
 * Lightweight two-tone emergency siren using Web Audio API with safe no-op
 * fallback when AudioContext is unavailable or blocked.
 */
export function createSosSiren({
  AudioContextClass = null,
  intervalMs = 450,
  setIntervalFn = (...args) => setInterval(...args),
  clearIntervalFn = (...args) => clearInterval(...args),
} = {}) {
  let ctx = null;
  let oscillator = null;
  let gainNode = null;
  let toneTimer = null;
  let playing = false;
  let highTone = true;

  const resolveAudioCtxClass = () => {
    if (AudioContextClass) return AudioContextClass;
    if (typeof globalThis !== 'undefined') {
      return globalThis.AudioContext || globalThis.webkitAudioContext || null;
    }
    return null;
  };

  const stop = () => {
    playing = false;
    if (toneTimer !== null) {
      clearIntervalFn(toneTimer);
      toneTimer = null;
    }
    if (oscillator) {
      try {
        oscillator.stop();
        oscillator.disconnect();
      } catch (_) {}
      oscillator = null;
    }
    if (gainNode) {
      try {
        gainNode.disconnect();
      } catch (_) {}
      gainNode = null;
    }
    if (ctx) {
      try {
        ctx.close?.();
      } catch (_) {}
      ctx = null;
    }
  };

  const start = () => {
    if (playing) return true;
    const Ctor = resolveAudioCtxClass();
    if (!Ctor) {
      return false;
    }

    try {
      ctx = new Ctor();
      if (ctx.state === 'suspended') {
        ctx.resume?.().catch?.(() => {});
      }
      oscillator = ctx.createOscillator();
      gainNode = ctx.createGain();
      oscillator.type = 'sawtooth';
      oscillator.frequency.value = 880;
      gainNode.gain.value = 0.08;
      oscillator.connect(gainNode);
      gainNode.connect(ctx.destination);
      oscillator.start();
      playing = true;
      highTone = true;

      toneTimer = setIntervalFn(() => {
        if (!oscillator) return;
        highTone = !highTone;
        oscillator.frequency.value = highTone ? 880 : 660;
      }, intervalMs);
      return true;
    } catch (_) {
      stop();
      return false;
    }
  };

  return {
    start,
    stop,
    isPlaying: () => playing,
  };
}

/**
 * Deterministic controller for the 2-second SOS hold gesture and 5-second cancel window.
 */
export function createSosTriggerController({
  holdDurationMs = SOS_HOLD_DURATION_MS,
  cancelWindowMs = SOS_CANCEL_WINDOW_MS,
  tickMs = 100,
  setTimeoutFn = (...args) => setTimeout(...args),
  clearTimeoutFn = (...args) => clearTimeout(...args),
  setIntervalFn = (...args) => setInterval(...args),
  clearIntervalFn = (...args) => clearInterval(...args),
  nowFn = () => Date.now(),
  onStateChange = () => {},
  onTriggerReady = () => {},
} = {}) {
  let state = {
    phase: 'idle', // 'idle' | 'holding' | 'countdown' | 'sending' | 'sent' | 'cancelled' | 'error'
    holdProgress: 0,
    cancelRemainingMs: 0,
    shortTapRejected: false,
    feedback: '',
  };

  let holdTimer = null;
  let holdInterval = null;
  let countdownTimer = null;
  let countdownInterval = null;
  let holdStartedAt = 0;
  let countdownEndsAt = 0;
  let dispatchTriggered = false;

  const emit = (patch) => {
    state = { ...state, ...patch };
    onStateChange({ ...state });
  };

  const clearHoldTimers = () => {
    if (holdTimer !== null) {
      clearTimeoutFn(holdTimer);
      holdTimer = null;
    }
    if (holdInterval !== null) {
      clearIntervalFn(holdInterval);
      holdInterval = null;
    }
  };

  const clearCountdownTimers = () => {
    if (countdownTimer !== null) {
      clearTimeoutFn(countdownTimer);
      countdownTimer = null;
    }
    if (countdownInterval !== null) {
      clearIntervalFn(countdownInterval);
      countdownInterval = null;
    }
  };

  const clearAllTimers = () => {
    clearHoldTimers();
    clearCountdownTimers();
  };

  const fireDispatch = () => {
    if (dispatchTriggered || state.phase === 'sending') return;
    dispatchTriggered = true;
    clearAllTimers();
    emit({
      phase: 'sending',
      holdProgress: 1,
      cancelRemainingMs: 0,
      shortTapRejected: false,
      feedback: 'Sending SOS alert...',
    });
    onTriggerReady();
  };

  const beginCountdown = () => {
    clearHoldTimers();
    clearCountdownTimers();
    dispatchTriggered = false;
    countdownEndsAt = nowFn() + cancelWindowMs;

    emit({
      phase: 'countdown',
      holdProgress: 1,
      cancelRemainingMs: cancelWindowMs,
      shortTapRejected: false,
      feedback: `SOS armed! Sending in ${Math.ceil(cancelWindowMs / 1000)}s unless cancelled.`,
    });

    countdownInterval = setIntervalFn(() => {
      if (state.phase !== 'countdown') return;
      const remaining = Math.max(0, countdownEndsAt - nowFn());
      emit({ cancelRemainingMs: remaining });
    }, tickMs);

    countdownTimer = setTimeoutFn(() => {
      if (state.phase !== 'countdown') return;
      fireDispatch();
    }, cancelWindowMs);
  };

  return {
    getState: () => ({ ...state }),

    startHold: () => {
      if (state.phase === 'holding' || state.phase === 'countdown' || state.phase === 'sending') {
        return;
      }
      clearAllTimers();
      dispatchTriggered = false;
      holdStartedAt = nowFn();

      emit({
        phase: 'holding',
        holdProgress: 0,
        cancelRemainingMs: 0,
        shortTapRejected: false,
        feedback: `Keep holding (${(holdDurationMs / 1000).toFixed(0)}s) to arm SOS...`,
      });

      holdInterval = setIntervalFn(() => {
        if (state.phase !== 'holding') return;
        const elapsed = Math.max(0, nowFn() - holdStartedAt);
        const progress = Math.min(1, elapsed / holdDurationMs);
        emit({ holdProgress: progress });
      }, tickMs);

      holdTimer = setTimeoutFn(() => {
        if (state.phase !== 'holding') return;
        beginCountdown();
      }, holdDurationMs);
    },

    releaseHold: () => {
      if (state.phase !== 'holding') return;
      clearHoldTimers();
      emit({
        phase: 'idle',
        holdProgress: 0,
        cancelRemainingMs: 0,
        shortTapRejected: true,
        feedback: `Short tap ignored — press and hold for ${(holdDurationMs / 1000).toFixed(0)} seconds to arm SOS.`,
      });
    },

    cancelCountdown: () => {
      if (state.phase !== 'countdown') return false;
      clearCountdownTimers();
      dispatchTriggered = false;
      emit({
        phase: 'cancelled',
        holdProgress: 0,
        cancelRemainingMs: 0,
        shortTapRejected: false,
        feedback: 'SOS cancelled before broadcast.',
      });
      return true;
    },

    sendImmediately: () => {
      if (state.phase !== 'countdown') return false;
      fireDispatch();
      return true;
    },

    markSent: (message = 'SOS alert confirmed and broadcast to convoy members.') => {
      clearAllTimers();
      emit({
        phase: 'sent',
        holdProgress: 0,
        cancelRemainingMs: 0,
        shortTapRejected: false,
        feedback: message,
      });
    },

    markError: (message = 'Could not reach server. Use the offline SMS draft below.') => {
      clearAllTimers();
      dispatchTriggered = false;
      emit({
        phase: 'error',
        holdProgress: 0,
        cancelRemainingMs: 0,
        shortTapRejected: false,
        feedback: message,
      });
    },

    reset: () => {
      clearAllTimers();
      dispatchTriggered = false;
      emit({
        phase: 'idle',
        holdProgress: 0,
        cancelRemainingMs: 0,
        shortTapRejected: false,
        feedback: '',
      });
    },

    dispose: () => {
      clearAllTimers();
      dispatchTriggered = false;
    },
  };
}
