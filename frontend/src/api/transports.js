import api from './auth';

const transportPath = (tripId) => `/trips/${tripId}/transports`;
export const transportsQueryKey = (tripId, userId) => ['trip-transports', tripId, userId];
export const getTransports = (tripId, { signal } = {}) => api.get(transportPath(tripId), { signal });
export const createTransport = (tripId, data) => api.post(transportPath(tripId), data);
export const updateTransport = (tripId, id, data) => api.put(`${transportPath(tripId)}/${id}`, data);
export const deleteTransport = (tripId, id) => api.delete(`${transportPath(tripId)}/${id}`);
