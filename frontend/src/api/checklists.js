import api from './auth';

const path = (tripId, kind) => `/trips/${tripId}/lists/${kind}`;
export const getChecklist = (tripId, kind, { signal } = {}) => api.get(path(tripId, kind), { signal });
export const createChecklistItem = (tripId, kind, data) => api.post(path(tripId, kind), data);
export const updateChecklistItem = (tripId, kind, id, data) => api.put(`${path(tripId, kind)}/${id}`, data);
export const setChecklistCompletion = (tripId, kind, id, completed) =>
  api.patch(`${path(tripId, kind)}/${id}/completion`, { completed });
export const deleteChecklistItem = (tripId, kind, id) => api.delete(`${path(tripId, kind)}/${id}`);
