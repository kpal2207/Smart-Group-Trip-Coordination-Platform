import { getSpeedBasedPollingInterval } from './geolocation.js';

export function createGpsSubmissionThrottle() {
  let lastSubmittedAt = null;

  return {
    reset() {
      lastSubmittedAt = null;
    },

    shouldSubmit(speedKmh, { immediate = false, now = performance.now() } = {}) {
      if (!immediate && lastSubmittedAt !== null &&
          now - lastSubmittedAt < getSpeedBasedPollingInterval(speedKmh)) {
        return false;
      }
      lastSubmittedAt = now;
      return true;
    },
  };
}

/**
 * Broadcasts accepted GPS pings in order. Changing privacy, ending a watch,
 * or leaving a trip invalidates any requests still in flight.
 */
export function createGpsTelemetryPublisher() {
  let revision = 0;
  let nextPing = 0;
  let lastBroadcast = 0;

  return {
    invalidate() {
      revision += 1;
    },

    async publish({ persist, canBroadcast, broadcast, onPersistenceError }) {
      const requestRevision = revision;
      const ping = ++nextPing;

      try {
        await persist();
      } catch (error) {
        if (requestRevision === revision) onPersistenceError(error);
        return;
      }

      if (requestRevision !== revision || ping <= lastBroadcast || !canBroadcast()) return;

      lastBroadcast = ping;
      broadcast();
    },
  };
}
