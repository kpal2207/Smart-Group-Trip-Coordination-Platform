import api from './auth';

const itineraryPath = (tripId) => `/trips/${tripId}/itinerary`;
export const itineraryQueryKey = (tripId, userId) => ['trip-itinerary', tripId, userId];
export const nextStopQueryKey = (tripId, userId) => ['trip-next-stop', tripId, userId];

export const getItinerarySnapshot = (tripId, { signal } = {}) => api.get(`${itineraryPath(tripId)}/snapshot`, { signal });
export const createItineraryStop = (tripId, payload) => api.post(itineraryPath(tripId), payload);
export const updateItineraryStop = (tripId, stopId, payload) => api.put(`${itineraryPath(tripId)}/${stopId}`, payload);
export const deleteItineraryStop = (tripId, stopId) => api.delete(`${itineraryPath(tripId)}/${stopId}`);
export const reorderItineraryDay = (tripId, day, stopIds) =>
  api.put(`${itineraryPath(tripId)}/days/${day}/order`, { stop_ids: stopIds });

export const getSavedPlaces = (tripId, { signal } = {}) => api.get(`${itineraryPath(tripId)}/places`, { signal });
export const createSavedPlace = (tripId, payload) => api.post(`${itineraryPath(tripId)}/places`, payload);
export const scheduleSavedPlace = (tripId, placeId, stopDate) =>
  api.post(`${itineraryPath(tripId)}/places/${placeId}/schedule`, { stop_date: stopDate });
export const deleteSavedPlace = (tripId, placeId) => api.delete(`${itineraryPath(tripId)}/places/${placeId}`);
export const getNextStop = (tripId, { signal } = {}) => api.get(`${itineraryPath(tripId)}/next-stop`, { signal });
export const designateNextStop = (tripId, stopId) => api.put(`${itineraryPath(tripId)}/next-stop/${stopId}`);
export const getNextStopWeather = (tripId, { signal } = {}) => api.get(`${itineraryPath(tripId)}/next-stop/weather`, { signal, timeout: 5000 });
