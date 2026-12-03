import api from './auth';

// GET /geocode/search — authenticated place search (Nominatim via the backend)
export const searchPlaces = (query, { signal } = {}) =>
  api.get('/geocode/search', { params: { q: query }, signal }).then(({ data }) => data);

// GET /geocode/reverse — name and address for a dropped pin
export const reverseGeocode = (latitude, longitude, { signal } = {}) =>
  api.get('/geocode/reverse', { params: { lat: latitude, lng: longitude }, signal }).then(({ data }) => data);
