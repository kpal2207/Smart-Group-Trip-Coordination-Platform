import api from './auth';

export const getTravelRecords = ({ signal }) => api.get('/travel/records', { signal });
export const getAtlasStops = ({ signal }) => api.get('/travel/atlas', { signal });
export const saveTravelRecord = (id, data) => id
  ? api.put(`/travel/records/${id}`, data)
  : api.post('/travel/records', data);
export const deleteTravelRecord = (id) => api.delete(`/travel/records/${id}`);
