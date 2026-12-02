import api from './auth';

const path = (tripId) => `/trips/${tripId}/collaboration`;
export const getPolls = (tripId, { signal } = {}) => api.get(`${path(tripId)}/polls`, { signal });
export const openPoll = (tripId, data) => api.post(`${path(tripId)}/polls`, data);
export const voteInPoll = (tripId, pollId, index) => api.put(`${path(tripId)}/polls/${pollId}/vote`, { option_index: index });
export const closePoll = (tripId, pollId) => api.put(`${path(tripId)}/polls/${pollId}/close`);
export const getTripNotes = (tripId, { signal } = {}) => api.get(`${path(tripId)}/notes`, { signal });
export const addTripNote = (tripId, data) => api.post(`${path(tripId)}/notes`, data);
export const deleteTripNote = (tripId, noteId) => api.delete(`${path(tripId)}/notes/${noteId}`);
export const getTripChat = (tripId, { signal, beforeId } = {}) =>
  api.get(`${path(tripId)}/chat`, { signal, params: { before_id: beforeId } });
export const sendTripChatMessage = (tripId, body) => api.post(`${path(tripId)}/chat`, { body });
