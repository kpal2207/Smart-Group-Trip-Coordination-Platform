import { calculateHaversineDistance } from './geolocation.js';
import { formatRouteDistance, formatRouteDuration, validateLatLngPair } from './tripRouteUtils.js';

export function getItineraryLegs(stops) {
  return stops.slice(1).map((stop, index) => ({
    fromId: stops[index].id,
    toId: stop.id,
    origin: validateLatLngPair(stops[index].latitude, stops[index].longitude),
    destination: validateLatLngPair(stop.latitude, stop.longitude),
  }));
}

export async function loadItineraryEstimates(legs, fetchRoute, signal) {
  const estimates = {};
  for (let index = 0; index < legs.length; index += 3) {
    signal?.throwIfAborted();
    await Promise.all(legs.slice(index, index + 3).map(async ({ fromId, origin, destination }) => {
      if (!origin || !destination) {
        estimates[fromId] = 'Distance unavailable. One or both stops have no coordinates.';
        return;
      }
      try {
        const { data } = await fetchRoute(origin, destination, { signal });
        if (data.source === 'osrm') {
          estimates[fromId] = [formatRouteDistance(data.distance_m), formatRouteDuration(data.duration_s), 'road estimate']
            .filter(Boolean).join(' · ');
        } else if (data.source === 'straight_line') {
          const meters = calculateHaversineDistance(origin, destination) * 1000;
          estimates[fromId] = `${formatRouteDistance(meters)} straight line · drive time unavailable`;
        } else {
          estimates[fromId] = 'Road estimate unavailable.';
        }
      } catch {
        signal?.throwIfAborted();
        estimates[fromId] = 'Road estimate unavailable.';
      }
    }));
  }
  return estimates;
}
