import api from './auth';

const path = (tripId) => `/trips/${tripId}/costs`;

export const getTripCosts = (tripId, { signal } = {}) => api.get(path(tripId), { signal });
export const setTripSpendingCap = (tripId, currency, amount) =>
  api.put(`${path(tripId)}/caps/${encodeURIComponent(currency)}`, { amount });
export const removeTripSpendingCap = (tripId, currency) =>
  api.delete(`${path(tripId)}/caps/${encodeURIComponent(currency)}`);
export const exportTripExpenses = (tripId) =>
  api.get(`${path(tripId)}/expenses.csv`, { responseType: 'blob', timeout: 30_000 });
