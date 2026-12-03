import api from './auth';

const itineraryAssistantPath = (tripId) => `/trips/${tripId}/itinerary/assistant`;

export const draftAIItinerary = (tripId, preferences) =>
  api.post(`${itineraryAssistantPath(tripId)}/draft`, preferences, { timeout: 40000 });

export const applyAIItineraryDraft = (tripId, stops) =>
  api.post(`${itineraryAssistantPath(tripId)}/apply`, { stops });
