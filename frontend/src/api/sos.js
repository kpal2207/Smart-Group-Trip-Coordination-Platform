import api from './auth';

/**
 * Emergency SOS API client for Sprint 4 sender & host resolution flows.
 */

export const createSosAlert = (tripId, payload = {}) =>
  api.post(`/trips/${tripId}/sos`, payload);

export const getActiveSosAlerts = (tripId, { signal } = {}) =>
  api.get(`/trips/${tripId}/sos/active`, { signal });

export const acknowledgeSosAlert = (tripId, sosId) =>
  api.post(`/trips/${tripId}/sos/${sosId}/acknowledge`);

export const resolveSosAlert = (tripId, sosId) =>
  api.post(`/trips/${tripId}/sos/${sosId}/resolve`);

export const cancelSosAlert = (tripId, sosId) =>
  api.post(`/trips/${tripId}/sos/${sosId}/cancel`);
