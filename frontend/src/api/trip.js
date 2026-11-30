import api from './auth';

/**
 * Trip API Service
 * Reuses the existing Axios instance with automatic JWT Bearer token attachment.
 */

// POST /trips/ — Create a new trip
export const createTrip = (data) => api.post('/trips/', data);

// GET /trips/ — List trips for the authenticated user
export const getMyTrips = () => api.get('/trips/');

// GET /trips/{trip_id} — Get details of a single trip
export const getTripDetails = (tripId) => api.get(`/trips/${tripId}`);

// Requests explicit { latitude, longitude } points and returns GeoJSON [lng, lat].
export const getTripRoute = (tripId, origin, destination, { signal } = {}) =>
  api.post(`/trips/${tripId}/route`, { origin, destination }, { signal });

// POST /trips/join — Join a trip via JSON payload {"trip_code": "..."}
export const joinTripByCode = (tripCode) => api.post('/trips/join', { trip_code: tripCode });

// GET /trips/{trip_id}/rsvp-summary — Get RSVP counts, deadline state, and member statuses
export const getTripRsvpSummary = (tripId) => api.get(`/trips/${tripId}/rsvp-summary`);

// PUT /trips/{trip_id}/rsvp — Submit or update current user's RSVP ('going' | 'maybe' | 'declined')
export const submitTripRsvp = (tripId, status) => api.put(`/trips/${tripId}/rsvp`, { status });

// PATCH /trips/{trip_id}/rsvp-deadline — Host-only update of the RSVP deadline
export const updateTripRsvpDeadline = (tripId, rsvpDeadline) =>
  api.patch(`/trips/${tripId}/rsvp-deadline`, { rsvp_deadline: rsvpDeadline });
