import api from './auth';

const path = (tripId) => `/trips/${tripId}/costs`;
export const getTripCosts = (tripId, { signal } = {}) => api.get(path(tripId), { signal });
export const setTripCap = (tripId, currency, amount) => api.put(`${path(tripId)}/caps/${currency}`, { amount });
export const removeTripCap = (tripId, currency) => api.delete(`${path(tripId)}/caps/${currency}`);
export const exportTripExpenses = (tripId) => api.get(`${path(tripId)}/expenses.csv`, { responseType: 'blob', timeout: 30_000 });
