/**
 * Supabase Realtime channel names and options for trip-scoped channels.
 *
 * Every trip channel is private: Realtime admits a subscriber only when the
 * database policies on realtime.messages allow the signed-in user.
 *
 * - convoy:<trip>:<epoch>  live GPS, published only by the backend. `epoch` is
 *   the trip's `realtime_epoch`; it changes when a member is removed, so their
 *   old subscription receives nothing new. Browsers cannot send here, so a
 *   ping's sender identity always comes from the server.
 * The development-only highway simulation runs locally and uses no channel;
 * the former member-writable `convoy-sim:<trip>` topic is closed by migration
 * b9c0d1e2f3a4.
 * - trip-lifecycle:<trip>  server "refetch this trip" signals.
 * - sos-alerts:<trip>      server SOS signals (see sosSender.js).
 */

export const CONVOY_CHANNEL_PREFIX = 'convoy:';
export const TRIP_LIFECYCLE_CHANNEL_PREFIX = 'trip-lifecycle:';

export function getConvoyChannelTopic(tripId, epoch = 1) {
  return `${CONVOY_CHANNEL_PREFIX}${tripId}:${epoch}`;
}

export function getTripLifecycleChannelTopic(tripId) {
  return `${TRIP_LIFECYCLE_CHANNEL_PREFIX}${tripId}`;
}

/** Receive-only private channel for server-published GPS pings. */
export function buildConvoyChannelConfig() {
  return { config: { private: true } };
}

export function buildTripLifecycleChannelConfig() {
  return { config: { private: true } };
}
