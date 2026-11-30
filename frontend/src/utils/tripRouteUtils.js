/**
 * Trip Route & Destination Utilities (pure functions, no React / Leaflet imports)
 *
 * Handles:
 * - Validating trip meeting-point coordinates as the route destination
 * - Selecting a valid, live (fresh, non-ghost) origin from convoy telemetry
 * - Converting backend GeoJSON LineString [longitude, latitude] -> Leaflet [latitude, longitude]
 * - Deriving explicit render state for "osrm", "straight_line" fallback, loading, and errors
 * - Building an isolated development-only simulated timeout response for pair demos
 */

import {
  classifyMember,
  getMemberCoordinates,
  getMemberId,
  isGhostMember,
  MARKER_STATUS,
  toFiniteNumber,
} from './convoyMapUtils.js';
import { getValidConvoyVehicles } from './geolocation.js';

export const FALLBACK_ROUTE_LABEL = 'Straight-line fallback — road routing unavailable.';
export const ROAD_ROUTE_LABEL = 'Road route';

/**
 * Validates a latitude/longitude pair and rejects Null Island (0, 0) and out-of-range values.
 *
 * @param {unknown} lat
 * @param {unknown} lng
 * @returns {{ latitude: number, longitude: number } | null}
 */
export function validateLatLngPair(lat, lng) {
  const latitude = toFiniteNumber(lat);
  const longitude = toFiniteNumber(lng);
  if (latitude === null || longitude === null) return null;
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
  if (latitude === 0 && longitude === 0) return null;
  return { latitude, longitude };
}

/**
 * Extracts validated destination coordinates and display name from a trip's meeting point.
 * Never falls back to text geocoding or arbitrary coordinates.
 *
 * @param {Object|null|undefined} trip
 * @returns {{ latitude: number, longitude: number, position: [number, number], name: string, tripDestination: string|null } | null}
 */
export function resolveTripDestination(trip) {
  if (!trip || typeof trip !== 'object') return null;

  const coords = validateLatLngPair(trip.meeting_point_lat, trip.meeting_point_lng);
  if (!coords) return null;

  const meetingName =
    typeof trip.meeting_point_name === 'string' && trip.meeting_point_name.trim()
      ? trip.meeting_point_name.trim()
      : null;
  const tripDestination =
    typeof trip.destination === 'string' && trip.destination.trim()
      ? trip.destination.trim()
      : null;

  return {
    latitude: coords.latitude,
    longitude: coords.longitude,
    position: [coords.latitude, coords.longitude],
    name: meetingName || tripDestination || 'Meeting Point',
    tripDestination,
  };
}

function isLiveCandidate(member, now) {
  if (!member || typeof member !== 'object') return null;
  if (isGhostMember(member)) return null;

  const coords = getMemberCoordinates(member);
  const { status } = classifyMember(member, {
    hasCoordinates: coords !== null,
    now,
  });

  if (!coords || status !== MARKER_STATUS.FRESH) {
    return null;
  }

  return {
    member,
    coords,
    id: getMemberId(member),
    name: (typeof member.name === 'string' && member.name.trim()) || 'Convoy Member',
  };
}

function findDesignatedLeaderCandidate(members, { leaderId = null, now = Date.now() } = {}) {
  const valid = getValidConvoyVehicles(members, now);
  if (valid.length === 0) return null;

  if (leaderId != null) {
    const byLeaderId = valid.find((m) => getMemberId(m) === String(leaderId));
    if (byLeaderId) return byLeaderId;
  }

  // Match ConvoyTracker.jsx leader-selection logic: designated lead or highest speed among valid vehicles.
  const designatedLead = valid.find(
    (m) =>
      m.is_lead ||
      m.user_id === 'sim-car-1' ||
      (typeof m.user_id === 'string' && m.user_id.endsWith('sim-car-1')) ||
      m.name?.includes('Lead')
  );
  const sorted = [...valid].sort((a, b) => (b.speed_kmh || 0) - (a.speed_kmh || 0));
  return designatedLead || sorted[0] || null;
}

/**
 * Selects a valid, live origin coordinate from convoy member telemetry.
 *
 * Priority:
 *  1. Current authenticated user's live ('fresh', non-ghost) location
 *  2. Convoy leader's live ('fresh', non-ghost) location (matching ConvoyTracker.jsx)
 *
 * Rejects Ghost Mode, unavailable, stale, and invalid coordinates.
 *
 * @param {Array<Object>} convoyMembers
 * @param {Object} [options]
 * @param {string|number|null} [options.currentUserId]
 * @param {string|number|null} [options.leaderId]
 * @param {number} [options.now]
 * @returns {{
 *   origin: { latitude: number, longitude: number, sourceType: 'current_user'|'convoy_leader', memberId: string|null, memberName: string } | null,
 *   reason: 'ok'|'no_members'|'ghost_only'|'stale_only'|'no_live_location',
 *   message: string|null
 * }}
 */
export function resolveRouteOrigin(
  convoyMembers,
  { currentUserId = null, leaderId = null, now = Date.now() } = {}
) {
  const list = Array.isArray(convoyMembers) ? convoyMembers.filter(Boolean) : [];
  if (list.length === 0) {
    return {
      origin: null,
      reason: 'no_members',
      message: 'A live location is needed before a route can be displayed. Share GPS or start the convoy simulator.',
    };
  }

  // 1. Prefer the current user's valid live location.
  if (currentUserId != null) {
    const currentMember = list.find((m) => getMemberId(m) === String(currentUserId));
    const liveSelf = isLiveCandidate(currentMember, now);
    if (liveSelf) {
      return {
        origin: {
          latitude: liveSelf.coords.latitude,
          longitude: liveSelf.coords.longitude,
          sourceType: 'current_user',
          memberId: liveSelf.id,
          memberName: liveSelf.name,
        },
        reason: 'ok',
        message: null,
      };
    }
  }

  // 2. Otherwise inspect the convoy leader selected by ConvoyTracker.jsx rules.
  const leaderCandidate = findDesignatedLeaderCandidate(list, { leaderId, now });
  if (leaderCandidate) {
    const liveLeader = isLiveCandidate(leaderCandidate, now);
    if (liveLeader) {
      return {
        origin: {
          latitude: liveLeader.coords.latitude,
          longitude: liveLeader.coords.longitude,
          sourceType: 'convoy_leader',
          memberId: liveLeader.id,
          memberName: liveLeader.name,
        },
        reason: 'ok',
        message: null,
      };
    }
  }

  // Classify why no live origin was available for a helpful, accurate message.
  let hasStale = false;
  let hasGhost = false;
  for (const m of list) {
    const coords = getMemberCoordinates(m);
    const { status } = classifyMember(m, { hasCoordinates: coords !== null, now });
    if (status === MARKER_STATUS.STALE) hasStale = true;
    if (status === MARKER_STATUS.GHOST) hasGhost = true;
  }

  if (hasStale) {
    return {
      origin: null,
      reason: 'stale_only',
      message: 'A fresh live location is needed before a route can be displayed (existing pings are stale).',
    };
  }
  if (hasGhost) {
    return {
      origin: null,
      reason: 'ghost_only',
      message: 'Live location is hidden by Ghost Mode. Disable Ghost Mode or share a live leader location to display a route.',
    };
  }

  return {
    origin: null,
    reason: 'no_live_location',
    message: 'A live location is needed before a route can be displayed. Share GPS or start the convoy simulator.',
  };
}

/**
 * Converts backend GeoJSON LineString coordinates [longitude, latitude]
 * into Leaflet-compatible [latitude, longitude] tuples.
 *
 * @param {Object|null|undefined} geometry
 * @returns {Array<[number, number]>}
 */
export function convertGeoJsonLineStringToLatLngs(geometry) {
  if (!geometry || geometry.type !== 'LineString' || !Array.isArray(geometry.coordinates)) {
    return [];
  }

  const positions = [];
  for (const point of geometry.coordinates) {
    if (!Array.isArray(point) || point.length < 2) {
      return [];
    }
    const [lng, lat] = point;
    const validated = validateLatLngPair(lat, lng);
    if (!validated) {
      return [];
    }
    positions.push([validated.latitude, validated.longitude]);
  }

  return positions.length >= 2 ? positions : [];
}

/**
 * Formats OSRM distance in meters cleanly. Returns null for missing/invalid values.
 */
export function formatRouteDistance(distanceM) {
  const meters = toFiniteNumber(distanceM);
  if (meters === null || meters < 0) return null;
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

/**
 * Formats OSRM duration in seconds cleanly. Returns null for missing/invalid values.
 */
export function formatRouteDuration(durationS) {
  const seconds = toFiniteNumber(durationS);
  if (seconds === null || seconds < 0) return null;
  const totalMinutes = Math.round(seconds / 60);
  if (totalMinutes < 1) return '< 1 min';
  if (totalMinutes < 60) return `${totalMinutes} min`;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

/**
 * Builds the UI/map render state from the route response, origin/destination availability,
 * loading status, and network errors.
 *
 * Never treats an unexpected frontend API error as a valid backend "straight_line" fallback.
 *
 * @param {Object|null|undefined} routeResponse
 * @param {Object} [context]
 * @returns {{
 *   status: 'missing_destination'|'missing_origin'|'loading'|'error'|'invalid_geometry'|'osrm'|'straight_line',
 *   positions: Array<[number, number]>,
 *   source: 'osrm'|'straight_line'|null,
 *   isFallback: boolean,
 *   isSimulatedTimeout: boolean,
 *   label: string|null,
 *   message: string|null,
 *   distanceText: string|null,
 *   durationText: string|null,
 * }}
 */
export function buildRouteRenderState(
  routeResponse,
  {
    hasDestination = false,
    hasOrigin = false,
    originMessage = null,
    isLoading = false,
    error = null,
    isSimulatedTimeout = false,
  } = {}
) {
  if (!hasDestination) {
    return {
      status: 'missing_destination',
      positions: [],
      source: null,
      isFallback: false,
      isSimulatedTimeout: false,
      label: null,
      message: 'Meeting point coordinates are not set for this trip, so a route cannot be displayed yet.',
      distanceText: null,
      durationText: null,
    };
  }

  if (!hasOrigin) {
    return {
      status: 'missing_origin',
      positions: [],
      source: null,
      isFallback: false,
      isSimulatedTimeout: false,
      label: null,
      message:
        originMessage ||
        'A live location is needed before a route can be displayed. Share GPS or start the convoy simulator.',
      distanceText: null,
      durationText: null,
    };
  }

  if (isLoading && !routeResponse) {
    return {
      status: 'loading',
      positions: [],
      source: null,
      isFallback: false,
      isSimulatedTimeout: false,
      label: null,
      message: 'Calculating route to meeting point…',
      distanceText: null,
      durationText: null,
    };
  }

  if (error && !routeResponse) {
    const detail = error?.response?.data?.detail || error?.message;
    return {
      status: 'error',
      positions: [],
      source: null,
      isFallback: false,
      isSimulatedTimeout: false,
      label: null,
      message: detail
        ? `Unable to load route: ${detail}`
        : 'Unable to load route right now. Please check your connection and try again.',
      distanceText: null,
      durationText: null,
    };
  }

  if (!routeResponse || (routeResponse.source !== 'osrm' && routeResponse.source !== 'straight_line')) {
    return {
      status: 'invalid_geometry',
      positions: [],
      source: null,
      isFallback: false,
      isSimulatedTimeout: false,
      label: null,
      message: 'Route data is currently unavailable.',
      distanceText: null,
      durationText: null,
    };
  }

  const positions = convertGeoJsonLineStringToLatLngs(routeResponse.geometry);
  if (positions.length < 2) {
    return {
      status: 'invalid_geometry',
      positions: [],
      source: routeResponse.source,
      isFallback: false,
      isSimulatedTimeout: false,
      label: null,
      message: 'Received invalid or incomplete route geometry from the server.',
      distanceText: null,
      durationText: null,
    };
  }

  if (routeResponse.source === 'straight_line') {
    return {
      status: 'straight_line',
      positions,
      source: 'straight_line',
      isFallback: true,
      isSimulatedTimeout: Boolean(isSimulatedTimeout),
      label: FALLBACK_ROUTE_LABEL,
      message: isSimulatedTimeout
        ? 'Simulated OSRM timeout active for demonstration.'
        : null,
      // Never display unavailable distance or duration as valid on fallback routes.
      distanceText: null,
      durationText: null,
    };
  }

  return {
    status: 'osrm',
    positions,
    source: 'osrm',
    isFallback: false,
    isSimulatedTimeout: false,
    label: ROAD_ROUTE_LABEL,
    message: null,
    distanceText: formatRouteDistance(routeResponse.distance_m),
    durationText: formatRouteDuration(routeResponse.duration_s),
  };
}

/**
 * Builds a deterministic straight-line RouteResponse equivalent to a backend
 * OSRM timeout, using the exact same origin and destination coordinates.
 * Intended strictly for development-mode demonstration.
 *
 * @param {{ latitude: number, longitude: number } | null} origin
 * @param {{ latitude: number, longitude: number } | null} destination
 * @returns {Object|null}
 */
export function buildSimulatedTimeoutRouteResponse(origin, destination) {
  const validOrigin = origin ? validateLatLngPair(origin.latitude, origin.longitude) : null;
  const validDest = destination ? validateLatLngPair(destination.latitude, destination.longitude) : null;
  if (!validOrigin || !validDest) return null;

  return {
    source: 'straight_line',
    geometry: {
      type: 'LineString',
      coordinates: [
        [validOrigin.longitude, validOrigin.latitude],
        [validDest.longitude, validDest.latitude],
      ],
    },
    distance_m: null,
    duration_s: null,
  };
}
