import api from './auth';

// Keep the SMS fallback prompt and let the SOS receiver manage its own retries.
const SOS_TIMEOUT_MS = 3000;

/**
 * Emergency SOS API client for Sprint 4 sender & host resolution flows.
 */

export const createSosAlert = (tripId, payload = {}) =>
  api.post(`/trips/${tripId}/sos`, payload, { timeout: SOS_TIMEOUT_MS });

export const getActiveSosAlerts = (tripId, { signal } = {}) =>
  api.get(`/trips/${tripId}/sos/active`, { signal, timeout: SOS_TIMEOUT_MS, retryOnWake: false });

export const acknowledgeSosAlert = (tripId, sosId) =>
  api.post(`/trips/${tripId}/sos/${sosId}/acknowledge`);

export const resolveSosAlert = (tripId, sosId) =>
  api.post(`/trips/${tripId}/sos/${sosId}/resolve`);

export const cancelSosAlert = (tripId, sosId) =>
  api.post(`/trips/${tripId}/sos/${sosId}/cancel`);
