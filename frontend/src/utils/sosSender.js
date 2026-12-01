/**
 * Pure utilities for Sprint 4 SOS sender trigger timing, siren feedback,
 * server-confirmed Supabase Realtime dispatch, and offline SMS fallback.
 *
 * Kept free of React imports so timer state transitions and draft formatting
 * can be unit-tested deterministically with `node --test`.
 */

export const SOS_HOLD_DURATION_MS = 2000;
export const SOS_CANCEL_WINDOW_MS = 5000;

export const SOS_REALTIME_EVENTS = {
  TRIGGERED: 'sos_triggered',
  ACKNOWLEDGED: 'sos_acknowledged',
  CANCELLED: 'sos_cancelled',
  RESOLVED: 'sos_resolved',
};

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
 * Builds an offline-ready emergency SMS message and `sms:` URI containing
 * verified GPS coordinates when available.
 */
export function buildSosSmsDraft({
  tripId = null,
  tripTitle = '',
  senderName = '',
  latitude = null,
  longitude = null,
  message = '',
} = {}) {
  const coords = extractSosCoordinates({ latitude, longitude });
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
 * Publishes an SOS lifecycle event over Supabase Realtime only when the channel is connected.
 */
export function publishSosRealtimeEvent(channel, event, alert, isRealtimeConnected = false) {
  if (!channel || !isRealtimeConnected || !alert) return false;
  channel.send({
    type: 'broadcast',
    event,
    payload: {
      id: alert.id,
      trip_id: alert.trip_id,
      user_id: alert.user_id,
      user_name: alert.user_name ?? null,
      status: alert.status,
      latitude: alert.latitude ?? null,
      longitude: alert.longitude ?? null,
      message: alert.message ?? null,
      created_at: alert.created_at ?? null,
      updated_at: alert.updated_at ?? null,
      resolved_at: alert.resolved_at ?? null,
    },
  });
  return true;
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

  const broadcastSent = publishSosRealtimeEvent(
    channel,
    SOS_REALTIME_EVENTS.TRIGGERED,
    savedAlert,
    isRealtimeConnected
  );

  return { alert: savedAlert, broadcastSent };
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
