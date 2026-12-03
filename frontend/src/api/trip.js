import api from './auth';

/**
 * Trip API Service
 * Reuses the existing Axios instance with automatic JWT Bearer token attachment.
 */

// POST /trips/ — Create a new trip
export const createTrip = (data) => api.post('/trips/', data);

// GET /trips/ — List trips for the authenticated user
export const getMyTrips = ({ signal } = {}) => api.get('/trips/', { signal });

// GET /trips/{trip_id} — Get details of a single trip
export const getTripDetails = (tripId, { signal } = {}) => api.get(`/trips/${tripId}`, { signal });

// Requests explicit { latitude, longitude } points and returns GeoJSON [lng, lat].
export const getTripRoute = (tripId, origin, destination, { signal } = {}) =>
  api.post(`/trips/${tripId}/route`, { origin, destination }, { signal });

// POST /trips/join — Join a trip via JSON payload {"trip_code": "..."}
export const joinTripByCode = (tripCode) => api.post('/trips/join', { trip_code: tripCode });

// GET /trips/{trip_id}/members — List enrolled members for the current trip
export const getTripMembers = (tripId, { signal } = {}) => api.get(`/trips/${tripId}/members`, { signal });

// PATCH /trips/{trip_id}/host — Transfer host ownership to an enrolled member
export const transferTripHost = (tripId, newHostId) =>
  api.patch(`/trips/${tripId}/host`, { new_host_id: Number(newHostId) });

// DELETE /trips/{trip_id}/members/{user_id} — Host-only member removal
export const removeTripMember = (tripId, memberUserId) =>
  api.delete(`/trips/${tripId}/members/${memberUserId}`);

// GET /trips/{trip_id}/rsvp-summary — Get RSVP counts and member statuses
export const getTripRsvpSummary = (tripId, { signal } = {}) => api.get(`/trips/${tripId}/rsvp-summary`, { signal });

// PUT /trips/{trip_id}/rsvp — Submit or update the current user's RSVP
export const submitTripRsvp = (tripId, status) => api.put(`/trips/${tripId}/rsvp`, { status });

// PATCH /trips/{trip_id}/rsvp-deadline — Host-only RSVP deadline update
export const updateTripRsvpDeadline = (tripId, rsvpDeadline) =>
  api.patch(`/trips/${tripId}/rsvp-deadline`, { rsvp_deadline: rsvpDeadline });

// PATCH /trips/{trip_id}/meeting-point — Host-only meeting point update
export const updateTripMeetingPoint = (tripId, payload) =>
  api.patch(`/trips/${tripId}/meeting-point`, payload);

// POST /trips/{trip_id}/end — Host-only early trip end
export const endTrip = (tripId) => api.post(`/trips/${tripId}/end`);

// Give Overpass time to respond before the backend returns its fallback.
export const getTripSmartStops = (tripId, { latitude, longitude, category }) =>
  api.post(
    `/trips/${tripId}/smart-stops`,
    category ? { latitude, longitude, category } : { latitude, longitude },
    { timeout: 12_000 },
  );
