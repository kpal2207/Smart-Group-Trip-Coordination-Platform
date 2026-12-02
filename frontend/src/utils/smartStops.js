/**
 * Smart Stops utilities (pure functions, no React/Leaflet imports).
 * Computes recommended convoy stops (regroup, fuel, rest) between an origin and
 * trip destination using Haversine distance and linear coordinate interpolation.
 */

import { calculateHaversineDistance } from './geolocation.js';
import { validateLatLngPair } from './tripRouteUtils.js';

export const SMART_STOP_CATEGORIES = Object.freeze({
  REGROUP: 'regroup',
  FUEL: 'fuel',
  REST: 'rest',
});

function interpolateCoord(origin, destination, fraction) {
  const lat = origin.latitude + (destination.latitude - origin.latitude) * fraction;
  const lng = origin.longitude + (destination.longitude - origin.longitude) * fraction;
  return {
    latitude: Number(lat.toFixed(6)),
    longitude: Number(lng.toFixed(6)),
  };
}

/**
 * Generates Smart Stop suggestions for a trip given an optional live origin and
 * validated meeting-point destination.
 */
export function buildSmartStops({
  trip = null,
  origin = null,
  destination = null,
} = {}) {
  const destCoords = destination
    ? validateLatLngPair(destination.latitude ?? destination.lat, destination.longitude ?? destination.lng)
    : trip
    ? validateLatLngPair(trip.meeting_point_lat, trip.meeting_point_lng)
    : null;

  if (!destCoords) {
    return [];
  }

  const destName =
    destination?.name ||
    (typeof trip?.meeting_point_name === 'string' && trip.meeting_point_name.trim()) ||
    trip?.destination ||
    'Meeting Point';

  const originCoords = origin
    ? validateLatLngPair(origin.latitude ?? origin.lat, origin.longitude ?? origin.lng)
    : null;

  const stops = [];

  if (originCoords) {
    const totalDistanceKm = calculateHaversineDistance(originCoords, destCoords);
    if (totalDistanceKm !== null && totalDistanceKm >= 2) {
      const midpoint = interpolateCoord(originCoords, destCoords, 0.5);
      stops.push({
        id: 'smart-stop-regroup-mid',
        category: SMART_STOP_CATEGORIES.REGROUP,
        name: `Convoy Regroup Checkpoint (~${(totalDistanceKm * 0.5).toFixed(1)} km)`,
        description: 'Halfway regroup point before approaching destination.',
        latitude: midpoint.latitude,
        longitude: midpoint.longitude,
        distanceFromOriginKm: Number((totalDistanceKm * 0.5).toFixed(1)),
      });

      if (totalDistanceKm >= 20) {
        const fuelPoint = interpolateCoord(originCoords, destCoords, 0.72);
        stops.push({
          id: 'smart-stop-fuel-72',
          category: SMART_STOP_CATEGORIES.FUEL,
          name: `Fuel & Hydration Stop (~${(totalDistanceKm * 0.72).toFixed(1)} km)`,
          description: 'Recommended fuel/EV top-up and rest break before final stretch.',
          latitude: fuelPoint.latitude,
          longitude: fuelPoint.longitude,
          distanceFromOriginKm: Number((totalDistanceKm * 0.72).toFixed(1)),
        });
      }
    }
  }

  stops.push({
    id: 'smart-stop-destination',
    category: SMART_STOP_CATEGORIES.REST,
    name: `Final Stop: ${destName}`,
    description: 'Primary trip meeting point & convoy arrival check-in.',
    latitude: destCoords.latitude,
    longitude: destCoords.longitude,
    distanceFromOriginKm: originCoords
      ? Number((calculateHaversineDistance(originCoords, destCoords) || 0).toFixed(1))
      : null,
  });

  return stops;
}
