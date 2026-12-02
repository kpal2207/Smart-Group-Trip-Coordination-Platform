import { buildTripLifecycleChannelConfig, getTripLifecycleChannelTopic } from './realtimeChannels.js';

export function tripQueryKey(tripId, userId) {
  return ['trip', tripId, userId];
}

/** Feature queries (first key element) to refetch when the server announces an area changed. */
export const AREA_QUERY_NAMES = {
  itinerary: ['trip-itinerary', 'trip-next-stop', 'trip-saved-places', 'trip-itinerary-drive', 'booking-stop-options'],
  bookings: ['trip-bookings', 'trip-files'],
  transports: ['trip-transports'],
  lists: ['trip-checklist'],
  collaboration: ['trip-chat', 'trip-notes', 'trip-polls'],
  costs: ['trip-costs'],
  files: ['trip-files'],
  journal: ['trip-journal'],
};

/** Queries to refetch for each server-announced change (prefix matches). */
export function tripChangeQueryKeys(tripId, userId, reason) {
  const keys = [tripQueryKey(tripId, userId)];
  if (reason === 'members_changed' || reason === 'host_changed') {
    keys.push(['trip-members', tripId], ['tripRsvpSummary', tripId], ['myTrips', userId]);
  }
  if (reason === 'ended') keys.push(['myTrips', userId]);
  return keys;
}

/** Matches feature queries for this trip whether the id was stored as a number or a string. */
export function areaQueryPredicate(tripId, reason) {
  const names = AREA_QUERY_NAMES[reason];
  if (!names) return null;
  return ({ queryKey }) => names.includes(queryKey[0]) && String(queryKey[1]) === String(tripId);
}

/**
 * Receive-only lifecycle channel. The backend publishes `trip_changed`
 * ({ trip_id, reason }) when a trip ends, is updated, changes host or gains or
 * loses members, and when a feature area (chat, plan, files, ...) changes; clients refetch from the API, which re-checks membership, so
 * a removed member's next fetch fails and their view closes.
 */
export function subscribeToTripRealtime({ supabase, tripId, userId, queryClient, onStatus }) {
  if (!supabase || !tripId || userId == null) return () => {};

  const refresh = (reason) => {
    const predicate = areaQueryPredicate(tripId, reason);
    if (predicate) {
      // A feature area changed (chat, plan, files, ...): refetch only that area.
      queryClient.invalidateQueries({ predicate });
      return;
    }
    for (const queryKey of tripChangeQueryKeys(tripId, userId, reason)) {
      queryClient.invalidateQueries({ queryKey });
    }
  };

  const channel = supabase
    .channel(getTripLifecycleChannelTopic(tripId), buildTripLifecycleChannelConfig())
    .on('broadcast', { event: 'trip_changed' }, ({ payload } = {}) => refresh(payload?.reason))
    .subscribe((status) => {
      // Fetch authoritative data after every successful (re)subscription, so
      // changes missed while disconnected are picked up.
      if (status === 'SUBSCRIBED') refresh('resubscribed');
      onStatus?.(status);
    });

  const cleanup = () => {
    void supabase.removeChannel(channel);
  };
  cleanup.channel = channel;
  return cleanup;
}
