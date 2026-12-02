import api from './auth';

const bookingPath = (tripId) => `/trips/${tripId}/bookings`;
export const bookingsQueryKey = (tripId, userId) => ['trip-bookings', tripId, userId];
export const getBookings = (tripId, { signal } = {}) => api.get(bookingPath(tripId), { signal });
export const createBooking = (tripId, payload) => api.post(bookingPath(tripId), payload);
export const updateBooking = (tripId, id, payload) => api.put(`${bookingPath(tripId)}/${id}`, payload);
export const deleteBooking = (tripId, id) => api.delete(`${bookingPath(tripId)}/${id}`);
