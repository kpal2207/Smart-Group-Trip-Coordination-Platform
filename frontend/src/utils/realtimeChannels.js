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
 * - convoy-sim:<trip>      demo simulation; members may broadcast, and
 *   everything received here is treated as simulated.
 * - trip-lifecycle:<trip>  server "refetch this trip" signals.
 * - sos-alerts:<trip>      server SOS signals (see sosSender.js).
 */

export const CONVOY_CHANNEL_PREFIX = 'convoy:';
export const CONVOY_SIMULATION_CHANNEL_PREFIX = 'convoy-sim:';
export const TRIP_LIFECYCLE_CHANNEL_PREFIX = 'trip-lifecycle:';

export function getConvoyChannelTopic(tripId, epoch = 1) {
  return `${CONVOY_CHANNEL_PREFIX}${tripId}:${epoch}`;
}

export function getConvoySimulationChannelTopic(tripId) {
  return `${CONVOY_SIMULATION_CHANNEL_PREFIX}${tripId}`;
}

export function getTripLifecycleChannelTopic(tripId) {
  return `${TRIP_LIFECYCLE_CHANNEL_PREFIX}${tripId}`;
}

/** Receive-only private channel for server-published GPS pings. */
export function buildConvoyChannelConfig() {
  return { config: { private: true } };
}

/** Members broadcast demo vehicles; `self: false` because the sender renders its own. */
export function buildConvoySimulationChannelConfig() {
  return { config: { private: true, broadcast: { self: false } } };
}

export function buildTripLifecycleChannelConfig() {
  return { config: { private: true } };
}
