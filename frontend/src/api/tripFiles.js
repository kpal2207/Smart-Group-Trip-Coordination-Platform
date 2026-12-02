import api from './auth';

const filesPath = (tripId) => `/trips/${tripId}/files`;
export const getTripFiles = (tripId, { signal } = {}) => api.get(filesPath(tripId), { signal });
export const uploadTripFile = (tripId, file, bookingId, journalPhoto) => api.post(filesPath(tripId), file, {
  params: { filename: file.name, booking_id: bookingId || undefined, journal_photo: journalPhoto || undefined },
  headers: { 'Content-Type': 'application/octet-stream' },
  timeout: 60_000,
});
export const downloadTripFile = (tripId, id) => api.get(`${filesPath(tripId)}/${id}/download`, { responseType: 'blob', timeout: 60_000 });
export const getTripFileLink = (tripId, id) => api.get(`${filesPath(tripId)}/${id}/link`);
export const deleteTripFile = (tripId, id) => api.delete(`${filesPath(tripId)}/${id}`);
