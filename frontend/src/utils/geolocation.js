/**
 * ConvoySync Geolocation & GIS Utilities
 * Sprint 2: Live Convoy Map, GPS Telemetry & Cloud Staging
 * 
 * Implements:
 * - Haversine great-circle distance (Earth Radius: 6,371 km)
 * - Convoy separation / lag detection (Threshold: 2.0 km)
 * - Speed-based telemetry polling intervals (>40 km/h: 5s, 10-40 km/h: 15s, <10 km/h: 30s)
 * - Convoy centroid & directional bearing calculations
 * - Multi-format coordinate normalization & Ghost Mode safety
 */

export const EARTH_RADIUS_KM = 6371;
export const DEFAULT_CONVOY_LAG_THRESHOLD_KM = 2.0;
export const DEFAULT_CONVOY_REGROUP_THRESHOLD_KM = 1.8;

export const POLLING_INTERVALS_MS = {
  FAST: 5000,       // > 40 km/h
  MODERATE: 15000,  // 10 - 40 km/h
  SLOW: 30000,      // < 10 km/h
  FALLBACK: 15000   // Unknown / null speed
};

export const POLLING_INTERVALS_SEC = {
  FAST: 5,
  MODERATE: 15,
  SLOW: 30,
  FALLBACK: 15
};

export const CONVOY_STATUS = {
  SAFE: 'SAFE',
  LAGGING: 'LAGGING',
  GHOST_MODE: 'GHOST_MODE',
  LOCATION_UNAVAILABLE: 'LOCATION_UNAVAILABLE',
  REFERENCE_UNAVAILABLE: 'REFERENCE_UNAVAILABLE'
};

/**
 * Normalizes coordinate input into standard { latitude, longitude } format.
 * Supports:
 * - Objects with `latitude` and `longitude`
 * - Objects with `lat` and `lng`
 * - Coordinate arrays `[latitude, longitude]`
 *
 * @param {Object|Array|null|undefined} coord
 * @returns {{ latitude: number, longitude: number } | null}
 */
export function normalizeCoordinates(coord) {
  if (!coord) return null;

  let lat = null;
  let lon = null;

  if (Array.isArray(coord) && coord.length >= 2) {
    lat = Number(coord[0]);
    lon = Number(coord[1]);
  } else if (typeof coord === 'object') {
    if ('latitude' in coord && 'longitude' in coord) {
      lat = Number(coord.latitude);
      lon = Number(coord.longitude);
    } else if ('lat' in coord && 'lng' in coord) {
      lat = Number(coord.lat);
      lon = Number(coord.lng);
    } else if ('lat' in coord && 'lon' in coord) {
      lat = Number(coord.lat);
      lon = Number(coord.lon);
    }
  }

  if (
    lat === null ||
    lon === null ||
    Number.isNaN(lat) ||
    Number.isNaN(lon) ||
    lat < -90 ||
    lat > 90 ||
    lon < -180 ||
    lon > 180
  ) {
    return null;
  }

  return { latitude: lat, longitude: lon };
}

/**
 * Converts degrees to radians.
 *
 * @param {number} degrees
 * @returns {number}
 */
function toRadians(degrees) {
  return (degrees * Math.PI) / 180;
}

/**
 * Converts radians to degrees.
 *
 * @param {number} radians
 * @returns {number}
 */
function toDegrees(radians) {
  return (radians * 180) / Math.PI;
}

/**
 * Calculates the great-circle distance between two geographic coordinates
 * using the Haversine formula and an Earth radius of 6,371 km.
 *
 * @param {Object|Array} coord1 First coordinate ({ latitude, longitude } or [lat, lng])
 * @param {Object|Array} coord2 Second coordinate ({ latitude, longitude } or [lat, lng])
 * @returns {number|null} Distance in kilometers, or null if coordinates are invalid
 */
export function calculateHaversineDistance(coord1, coord2) {
  const p1 = normalizeCoordinates(coord1);
  const p2 = normalizeCoordinates(coord2);

  if (!p1 || !p2) {
    return null;
  }

  // Exact coordinates identity check
  if (p1.latitude === p2.latitude && p1.longitude === p2.longitude) {
    return 0;
  }

  const dLat = toRadians(p2.latitude - p1.latitude);
  const dLon = toRadians(p2.longitude - p1.longitude);
  const lat1 = toRadians(p1.latitude);
  const lat2 = toRadians(p2.latitude);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);

  // Guard against slight floating point inaccuracies exceeding 1
  const clampedA = Math.min(Math.max(a, 0), 1);
  const c = 2 * Math.atan2(Math.sqrt(clampedA), Math.sqrt(1 - clampedA));

  return EARTH_RADIUS_KM * c;
}

/**
 * Calculates the geographic centroid (mean coordinates) of active convoy members.
 * Filters out members in Ghost Mode or with unavailable/invalid locations.
 *
 * @param {Array<Object>} members List of member objects
 * @returns {{ latitude: number, longitude: number } | null} Centroid coordinate or null
 */
export function calculateConvoyCentroid(members) {
  if (!Array.isArray(members) || members.length === 0) {
    return null;
  }

  let totalLat = 0;
  let totalLon = 0;
  let validCount = 0;

  for (const member of members) {
    if (!member) continue;
    // Check Ghost Mode
    if (member.is_ghost_mode === true || member.ghost_mode === true) {
      continue;
    }

    const coords = normalizeCoordinates(
      member.location || member.coordinates || member
    );

    if (coords) {
      totalLat += coords.latitude;
      totalLon += coords.longitude;
      validCount += 1;
    }
  }

  if (validCount === 0) {
    return null;
  }

  return {
    latitude: totalLat / validCount,
    longitude: totalLon / validCount
  };
}

/**
 * Checks whether a convoy member is lagging behind the group reference.
 * 
 * Reference can be:
 * - A single coordinate object or array (e.g., trip leader position)
 * - An array of all convoy members (in which case the centroid of active members is computed)
 *
 * Handles Ghost Mode and missing coordinates safely without throwing errors.
 *
 * @param {Object} member The member object or coordinate to evaluate
 * @param {Object|Array} reference Reference coordinate, leader object, or members array
 * @param {Object} [options]
 * @param {number} [options.thresholdKm=2.0] Lag threshold in kilometers (default: 2.0 km)
 * @param {boolean} [options.excludeSelfFromCentroid=true] Whether to exclude member when calculating centroid
 * @returns {{
 *   isLagging: boolean,
 *   distanceKm: number | null,
 *   thresholdKm: number,
 *   status: string,
 *   referenceCoord: { latitude: number, longitude: number } | null
 * }}
 */
export function checkConvoyLag(member, reference, options = {}) {
  const thresholdKm =
    typeof options.thresholdKm === 'number' && options.thresholdKm >= 0
      ? options.thresholdKm
      : DEFAULT_CONVOY_LAG_THRESHOLD_KM;

  const excludeSelf = options.excludeSelfFromCentroid !== false;

  // 1. Check if member is valid and not in Ghost Mode
  if (!member) {
    return {
      isLagging: false,
      distanceKm: null,
      thresholdKm,
      status: CONVOY_STATUS.LOCATION_UNAVAILABLE,
      referenceCoord: null
    };
  }

  if (member.is_ghost_mode === true || member.ghost_mode === true) {
    return {
      isLagging: false,
      distanceKm: null,
      thresholdKm,
      status: CONVOY_STATUS.GHOST_MODE,
      referenceCoord: null
    };
  }

  const memberCoords = normalizeCoordinates(
    member.location || member.coordinates || member
  );

  if (!memberCoords) {
    return {
      isLagging: false,
      distanceKm: null,
      thresholdKm,
      status: CONVOY_STATUS.LOCATION_UNAVAILABLE,
      referenceCoord: null
    };
  }

  // 2. Resolve reference position
  let referenceCoord = null;

  if (Array.isArray(reference)) {
    // Reference is a list of members
    let candidateMembers = reference;
    if (excludeSelf && member.id != null) {
      candidateMembers = reference.filter(m => m && m.id !== member.id);
    }
    referenceCoord = calculateConvoyCentroid(candidateMembers);
  } else if (reference && typeof reference === 'object') {
    referenceCoord = normalizeCoordinates(
      reference.location || reference.coordinates || reference
    );
  }

  if (!referenceCoord) {
    return {
      isLagging: false,
      distanceKm: null,
      thresholdKm,
      status: CONVOY_STATUS.REFERENCE_UNAVAILABLE,
      referenceCoord: null
    };
  }

  // 3. Compute distance and lag flag
  const distanceKm = calculateHaversineDistance(memberCoords, referenceCoord);

  if (distanceKm === null) {
    return {
      isLagging: false,
      distanceKm: null,
      thresholdKm,
      status: CONVOY_STATUS.LOCATION_UNAVAILABLE,
      referenceCoord
    };
  }

  const isLagging = distanceKm > thresholdKm;

  return {
    isLagging,
    distanceKm: Number(distanceKm.toFixed(3)),
    thresholdKm,
    status: isLagging ? CONVOY_STATUS.LAGGING : CONVOY_STATUS.SAFE,
    referenceCoord
  };
}

/**
 * Calculates the recommended polling interval based on current vehicle speed:
 * - > 40 km/h: 5s (5000 ms)
 * - 10 - 40 km/h: 15s (15000 ms)
 * - < 10 km/h: 30s (30000 ms)
 *
 * @param {number|null|undefined} speedKmh Vehicle speed in km/h
 * @param {Object} [options]
 * @param {boolean} [options.inSeconds=false] Return interval in seconds instead of milliseconds
 * @returns {number} Polling interval (in milliseconds by default, or seconds if inSeconds=true)
 */
export function getSpeedBasedPollingInterval(speedKmh, options = {}) {
  const inSeconds = options.inSeconds === true;
  const intervals = inSeconds ? POLLING_INTERVALS_SEC : POLLING_INTERVALS_MS;

  // Handle missing or invalid speed
  if (speedKmh === null || speedKmh === undefined || Number.isNaN(Number(speedKmh))) {
    return intervals.FALLBACK;
  }

  const speed = Number(speedKmh);

  if (speed < 0) {
    return intervals.SLOW;
  }

  if (speed > 40) {
    return intervals.FAST;
  }

  if (speed >= 10 && speed <= 40) {
    return intervals.MODERATE;
  }

  // speed < 10
  return intervals.SLOW;
}

/**
 * Calculates initial compass bearing (forward azimuth) from startCoord to endCoord in degrees (0 - 360°).
 * Useful for pointing convoy member navigation toward leader or centroid.
 *
 * @param {Object|Array} startCoord Start coordinate
 * @param {Object|Array} endCoord Destination coordinate
 * @returns {number|null} Bearing in degrees from true north (0-360°), or null if coordinates invalid
 */
export function calculateBearing(startCoord, endCoord) {
  const p1 = normalizeCoordinates(startCoord);
  const p2 = normalizeCoordinates(endCoord);

  if (!p1 || !p2) {
    return null;
  }

  const lat1 = toRadians(p1.latitude);
  const lat2 = toRadians(p2.latitude);
  const dLon = toRadians(p2.longitude - p1.longitude);

  const y = Math.sin(dLon) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);

  const initialBearingRadians = Math.atan2(y, x);
  const initialBearingDegrees = toDegrees(initialBearingRadians);

  // Normalize to 0 - 360
  return (initialBearingDegrees + 360) % 360;
}

/**
 * Human-readable distance formatter for Map & HUD tooltips.
 * e.g., 0.45 km -> "450 m", 2.345 km -> "2.3 km"
 *
 * @param {number|null|undefined} distanceKm
 * @returns {string} Formatted distance string
 */
export function formatDistance(distanceKm) {
  if (distanceKm === null || distanceKm === undefined || Number.isNaN(Number(distanceKm))) {
    return '--';
  }

  const d = Number(distanceKm);
  if (d < 1.0) {
    return `${Math.round(d * 1000)} m`;
  }
  return `${d.toFixed(1)} km`;
}

export const DEFAULT_STALE_AFTER_MS = 60_000;
const UNAVAILABLE_AFTER_MS = 300_000;

/** Choose a designated leader or the fastest vehicle from eligible candidates. */
export function selectConvoyLeader(vehicles) {
  const designatedLead = vehicles.find(
    (m) =>
      m.is_lead ||
      m.user_id === 'sim-car-1' ||
      (typeof m.user_id === 'string' && m.user_id.endsWith('sim-car-1')) ||
      m.name?.includes('Lead')
  );
  return designatedLead || [...vehicles].sort((a, b) => (b.speed_kmh || 0) - (a.speed_kmh || 0))[0] || null;
}

/**
 * Computes telemetry status based on recording age and privacy settings.
 * - 'hidden' if member is in Ghost Mode
 * - 'fresh' if last ping is <= 60 seconds old
 * - 'stale' if last ping is between 60 seconds and 300 seconds (5 min) old
 * - 'unavailable' if older than 300 seconds (5 min) or no ping recorded
 *
 * @param {Object} member
 * @param {Date|number|string} [currentTime=new Date()]
 * @returns {'fresh'|'stale'|'unavailable'|'hidden'}
 */
export function getMemberLocationStatus(member, currentTime = new Date()) {
  if (!member) return 'unavailable';
  if (member.is_ghost_mode || member.location_status === 'hidden') {
    return 'hidden';
  }
  if (!member.recorded_at) {
    return member.location_status || (member.latitude != null ? 'fresh' : 'unavailable');
  }

  const recordedMs = new Date(member.recorded_at).getTime();
  if (Number.isNaN(recordedMs)) {
    return member.location_status || 'unavailable';
  }

  const currentMs = new Date(currentTime).getTime();
  const ageMs = currentMs - recordedMs;

  if (ageMs <= DEFAULT_STALE_AFTER_MS) {
    return 'fresh';
  }
  if (ageMs <= UNAVAILABLE_AFTER_MS) {
    return 'stale';
  }
  return 'unavailable';
}

/**
 * Sanitizes telemetry payload for real-time broadcast.
 * Guarantees that when Ghost Mode is active, coordinates are masked to null
 * BEFORE leaving the client over WebSockets / Realtime channels.
 *
 * @param {Object} user
 * @param {Object} pingData
 * @returns {Object} Broadcast-safe payload
 */
export const LIVE_SHARING_WINDOW_MS = 2 * 60_000;

/**
 * True when the server has relayed a ping from this member recently (Ghost Mode
 * included: the member is sharing, only their position is hidden). Replaces
 * Realtime presence, which members could claim on behalf of someone else.
 */
export function isMemberSharingLive(member, currentTime = Date.now()) {
  if (!member || member.is_simulated || !member.recorded_at) return false;
  const recordedAt = new Date(member.recorded_at).getTime();
  const now = currentTime instanceof Date ? currentTime.getTime() : Number(currentTime);
  if (!Number.isFinite(recordedAt) || !Number.isFinite(now)) return false;
  const age = now - recordedAt;
  return age >= -30_000 && age <= LIVE_SHARING_WINDOW_MS;
}

export function buildBroadcastTelemetryPayload(user, pingData) {
  const isGhost = Boolean(pingData?.is_ghost_mode);
  return {
    user_id: user?.id,
    name: user?.name,
    ...pingData,
    latitude: isGhost ? null : (pingData?.latitude ?? null),
    longitude: isGhost ? null : (pingData?.longitude ?? null),
    speed_kmh: pingData?.speed_kmh ?? 0,
    heading: pingData?.heading ?? null,
    is_ghost_mode: isGhost,
    location_status: isGhost ? 'hidden' : 'fresh',
    recorded_at: pingData?.recorded_at || new Date().toISOString(),
  };
}

/**
 * Filters convoy members down to active, valid vehicles for radar/map plotting,
 * leader selection, centroid calculation, and lag alerts.
 * Strictly limits valid vehicles to members with valid coordinates and
 * a 'fresh' or 'stale' status (drops 'unavailable' and 'hidden' members).
 *
 * @param {Array<Object>} members
 * @param {Date|number|string} [currentTime=new Date()]
 * @returns {Array<Object>} Active vehicles with fresh or stale locations
 */
export function getValidConvoyVehicles(members, currentTime = new Date()) {
  if (!Array.isArray(members)) return [];
  return members.filter((m) => {
    if (!m || m.latitude == null || m.longitude == null || m.is_ghost_mode) {
      return false;
    }
    const status = getMemberLocationStatus(m, currentTime);
    return status === 'fresh' || status === 'stale';
  });
}

/**
 * Evaluates the separation alert state for a single vehicle using hysteresis
 * to prevent threshold flapping around the 2.0 km boundary.
 *
 * Rules:
 * - Emits a new alert only when the vehicle newly crosses separation threshold (> 2.0 km).
 * - Remains in alert state while separation persists, without emitting duplicate alerts.
 * - Resets alert state only when the vehicle regroups below regroup threshold (< 1.8 km).
 * - In the boundary region [1.8 km, 2.0 km], preserves previous alert state to prevent flapping.
 *
 * @param {Object|null|undefined} previousState - Previous state for this vehicle: { isAlertActive, distanceKm, ... }
 * @param {number|null} distanceKm - Current distance to lead vehicle in kilometers
 * @param {Object} [options]
 * @param {number} [options.separationThresholdKm=2.0] - Distance above which an alert triggers
 * @param {number} [options.regroupThresholdKm=1.8] - Distance below which an alert clears
 * @param {number|string} [options.timestamp] - Current timestamp
 * @returns {{
 *   isAlertActive: boolean,
 *   newAlertTriggered: boolean,
 *   newRegroupTriggered: boolean,
 *   distanceKm: number|null,
 *   lastTriggeredAt: number|string|null,
 *   lastRegroupedAt: number|string|null
 * }}
 */
export function evaluateVehicleAlertState(previousState, distanceKm, options = {}) {
  const separationThreshold =
    typeof options.separationThresholdKm === 'number' && options.separationThresholdKm >= 0
      ? options.separationThresholdKm
      : DEFAULT_CONVOY_LAG_THRESHOLD_KM;

  const regroupThreshold =
    typeof options.regroupThresholdKm === 'number' && options.regroupThresholdKm >= 0
      ? options.regroupThresholdKm
      : DEFAULT_CONVOY_REGROUP_THRESHOLD_KM;

  const timestamp = options.timestamp !== undefined ? options.timestamp : Date.now();
  const wasActive = Boolean(previousState?.isAlertActive);
  const lastTriggeredAt = previousState?.lastTriggeredAt || null;
  const lastRegroupedAt = previousState?.lastRegroupedAt || null;

  if (distanceKm === null || distanceKm === undefined || Number.isNaN(distanceKm)) {
    return {
      isAlertActive: wasActive,
      newAlertTriggered: false,
      newRegroupTriggered: false,
      distanceKm: null,
      lastTriggeredAt,
      lastRegroupedAt,
    };
  }

  const numericDist = Number(distanceKm);

  // 1. Separation condition: distance exceeds separation threshold
  if (numericDist > separationThreshold) {
    if (!wasActive) {
      // Transition from clear to alert -> emit new alert!
      return {
        isAlertActive: true,
        newAlertTriggered: true,
        newRegroupTriggered: false,
        distanceKm: numericDist,
        lastTriggeredAt: timestamp,
        lastRegroupedAt,
      };
    }
    // Already in alert -> remain active, but do NOT re-trigger alert (deduplicated)
    return {
      isAlertActive: true,
      newAlertTriggered: false,
      newRegroupTriggered: false,
      distanceKm: numericDist,
      lastTriggeredAt,
      lastRegroupedAt,
    };
  }

  // 2. Regroup condition: distance drops strictly below regroup threshold
  if (numericDist < regroupThreshold) {
    if (wasActive) {
      // Transition from alert to regrouped -> reset alert state
      return {
        isAlertActive: false,
        newAlertTriggered: false,
        newRegroupTriggered: true,
        distanceKm: numericDist,
        lastTriggeredAt,
        lastRegroupedAt: timestamp,
      };
    }
    return {
      isAlertActive: false,
      newAlertTriggered: false,
      newRegroupTriggered: false,
      distanceKm: numericDist,
      lastTriggeredAt,
      lastRegroupedAt,
    };
  }

  // 3. Hysteresis boundary zone [regroupThreshold, separationThreshold] (e.g. 1.8 km to 2.0 km)
  // Preserves existing state to prevent flapping around the 2.0 km threshold
  return {
    isAlertActive: wasActive,
    newAlertTriggered: false,
    newRegroupTriggered: false,
    distanceKm: numericDist,
    lastTriggeredAt,
    lastRegroupedAt,
  };
}

/**
 * Evaluates separation alerts independently across an entire fleet of vehicles.
 *
 * @param {Record<string, Object>} [previousRegistry={}] - Map of vehicleId -> VehicleAlertState
 * @param {Array<Object>} [vehicles=[]] - Array of vehicle telemetry objects
 * @param {Object|null} [leader=null] - Lead vehicle object for reference
 * @param {Object} [options]
 * @returns {{
 *   registry: Record<string, Object>,
 *   emittedAlerts: Array<Object>,
 *   regroupedAlerts: Array<Object>,
 *   activeAlertVehicles: Array<string|number>
 * }}
 */
export function evaluateConvoyAlertRegistry(
  previousRegistry = {},
  vehicles = [],
  leader = null,
  options = {}
) {
  const currentRegistry = { ...(previousRegistry || {}) };
  const emittedAlerts = [];
  const regroupedAlerts = [];
  const activeAlertVehicles = [];

  if (!Array.isArray(vehicles) || vehicles.length === 0) {
    return {
      registry: currentRegistry,
      emittedAlerts,
      regroupedAlerts,
      activeAlertVehicles,
    };
  }

  // Determine leader ID if leader is provided
  const leaderId = leader?.user_id || leader?.id;

  vehicles.forEach((veh) => {
    if (!veh) return;
    const vehicleId = veh.user_id || veh.id;
    if (!vehicleId) return;

    // Leader vehicle does not alert on its own separation
    if (leaderId && vehicleId === leaderId) {
      return;
    }

    // Resolve distance to leader
    let distKm = veh.distance_to_leader_km;
    if (
      distKm == null &&
      leader &&
      veh.latitude != null &&
      veh.longitude != null &&
      leader.latitude != null &&
      leader.longitude != null
    ) {
      distKm = calculateHaversineDistance(
        { latitude: leader.latitude, longitude: leader.longitude },
        { latitude: veh.latitude, longitude: veh.longitude }
      );
      if (distKm != null) {
        distKm = Number(distKm.toFixed(2));
      }
    }

    const prevState = currentRegistry[vehicleId];
    const newState = evaluateVehicleAlertState(prevState, distKm, options);
    currentRegistry[vehicleId] = newState;

    if (newState.isAlertActive) {
      activeAlertVehicles.push(vehicleId);
    }

    if (newState.newAlertTriggered) {
      emittedAlerts.push({
        vehicleId,
        vehicleName: veh.name || `Vehicle ${vehicleId}`,
        distanceKm: newState.distanceKm,
        thresholdKm: options.separationThresholdKm || DEFAULT_CONVOY_LAG_THRESHOLD_KM,
        timestamp: newState.lastTriggeredAt,
      });
    }

    if (newState.newRegroupTriggered) {
      regroupedAlerts.push({
        vehicleId,
        vehicleName: veh.name || `Vehicle ${vehicleId}`,
        distanceKm: newState.distanceKm,
        regroupThresholdKm: options.regroupThresholdKm || DEFAULT_CONVOY_REGROUP_THRESHOLD_KM,
        timestamp: newState.lastRegroupedAt,
      });
    }
  });

  return {
    registry: currentRegistry,
    emittedAlerts,
    regroupedAlerts,
    activeAlertVehicles,
  };
}

