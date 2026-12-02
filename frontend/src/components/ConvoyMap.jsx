import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MapContainer, TileLayer, Marker, Popup, Tooltip, Polyline, useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { formatDistance } from '../utils/geolocation';
import {
  buildMapEntries,
  getNextStaleAt,
  toFiniteNumber,
  DEFAULT_STALE_AFTER_MS,
  MARKER_STATUS,
} from '../utils/convoyMapUtils';
import { buildSosMapMarkers } from '../utils/sosReceiver';

/**
 * ConvoyMap — Leaflet + OpenStreetMap view of the convoy.
 *
 * Purely presentational: it reads the `members` array owned by ConvoyTracker
 * (simulator, device GPS and Supabase Realtime all feed that one state) and
 * keeps no location state, timers for data, or subscriptions of its own.
 *
 * Props
 *  - members      ConvoyTracker's members array (required)
 *  - leaderId     id of the lead vehicle as computed by ConvoyTracker (optional, falls back to member.is_lead)
 *  - staleAfterMs a ping older than this is shown as Stale (default 60 s)
 */

const OSM_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const OSM_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

// Shown only when there is nothing to plot (no marker is ever placed here): India overview.
const EMPTY_VIEW = { center: [20.5937, 78.9629], zoom: 5 };
const SINGLE_VEHICLE_ZOOM = 15;
const MAX_FIT_ZOOM = 16;
const FIT_PADDING = [48, 48];

const STATUS_LABEL = {
  [MARKER_STATUS.FRESH]: 'Fresh',
  [MARKER_STATUS.STALE]: 'Stale',
  [MARKER_STATUS.UNAVAILABLE]: 'Unavailable',
  [MARKER_STATUS.GHOST]: 'Ghost',
};

const PIN_COLORS = {
  [MARKER_STATUS.FRESH]: { fill: '#22c55e', stroke: '#14532d' },
  [MARKER_STATUS.STALE]: { fill: '#facc15', stroke: '#854d0e' },
  [MARKER_STATUS.UNAVAILABLE]: { fill: '#e2e8f0', stroke: '#64748b' },
};

/* ---------------------------------------------------------------- icons */

const GHOST_PATH =
  'M14 2C8 2 4 6.5 4 12.5V29l3.5-3 3.5 3 3-3 3 3 3.5-3 3.5 3V12.5C24 6.5 20 2 14 2z';

// Static strings only (no member data), so injecting them as HTML is safe.
const GHOST_SVG =
  `<svg width="28" height="32" viewBox="0 0 28 32" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">` +
  `<path d="${GHOST_PATH}" fill="#c4b5fd" stroke="#5b21b6" stroke-width="1.6" stroke-dasharray="3 2"/>` +
  `<circle cx="10.5" cy="13" r="2.2" fill="#2e1065"/><circle cx="17.5" cy="13" r="2.2" fill="#2e1065"/>` +
  `<ellipse cx="14" cy="19" rx="2" ry="2.6" fill="#2e1065"/></svg>`;

function pinSvg(status, isLead) {
  const { fill, stroke } = PIN_COLORS[status] || PIN_COLORS[MARKER_STATUS.UNAVAILABLE];
  const star =
    '<polygon points="13,8 14.6,11.4 18.3,11.8 15.5,14.3 16.3,18 13,16.1 9.7,18 10.5,14.3 7.7,11.8 11.4,11.4" ' +
    `fill="${stroke}"/>`;
  return (
    `<svg width="26" height="38" viewBox="0 0 26 38" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">` +
    `<path d="M13 1C6.4 1 1 6.3 1 12.8c0 9.2 12 24.2 12 24.2s12-15 12-24.2C25 6.3 19.6 1 13 1z" ` +
    `fill="${fill}" stroke="${stroke}" stroke-width="2"/>` +
    `<circle cx="13" cy="13" r="${isLead ? 7 : 5}" fill="#ffffff"/>${isLead ? star : ''}</svg>`
  );
}

function destinationPinSvg() {
  return (
    '<svg width="30" height="42" viewBox="0 0 30 42" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
    '<path d="M15 1C7.3 1 1 7.2 1 14.9c0 10.4 14 26.1 14 26.1s14-15.7 14-26.1C29 7.2 22.7 1 15 1z" ' +
    'fill="#e11d48" stroke="#881337" stroke-width="2"/>' +
    '<circle cx="15" cy="15" r="7" fill="#ffffff"/>' +
    '<circle cx="15" cy="15" r="3.4" fill="#e11d48"/>' +
    '</svg>'
  );
}

function sosPinSvg() {
  return (
    '<svg width="34" height="46" viewBox="0 0 34 46" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
    '<path d="M17 1C8.2 1 1 8.1 1 16.9c0 11.7 16 28.1 16 28.1s16-16.4 16-28.1C33 8.1 25.8 1 17 1z" ' +
    'fill="#dc2626" stroke="#fef2f2" stroke-width="2.2"/>' +
    '<circle cx="17" cy="17" r="10.5" fill="#7f1d1d"/>' +
    '<text x="17" y="20.5" text-anchor="middle" font-family="system-ui,sans-serif" font-size="9" font-weight="800" fill="#ffffff">SOS</text>' +
    '</svg>'
  );
}

// Icons are cached so a marker keeps the same icon object between renders
// (react-leaflet only calls setIcon when the prop identity changes).
const iconCache = new Map();

function getDestinationIcon() {
  const key = 'destination';
  if (!iconCache.has(key)) {
    iconCache.set(
      key,
      L.divIcon({
        html: destinationPinSvg(),
        className: 'convoy-pin-icon convoy-pin-icon--destination',
        iconSize: [30, 42],
        iconAnchor: [15, 42],
        popupAnchor: [0, -38],
        tooltipAnchor: [0, -38],
      })
    );
  }
  return iconCache.get(key);
}

function getSosIcon() {
  const key = 'sos-active';
  if (!iconCache.has(key)) {
    iconCache.set(
      key,
      L.divIcon({
        html: sosPinSvg(),
        className: 'convoy-pin-icon convoy-pin-icon--sos',
        iconSize: [34, 46],
        iconAnchor: [17, 46],
        popupAnchor: [0, -42],
        tooltipAnchor: [0, -42],
      })
    );
  }
  return iconCache.get(key);
}

function getMarkerIcon(status, isLead) {
  const key = `${status}:${isLead && status !== MARKER_STATUS.GHOST ? 'lead' : 'member'}`;
  if (!iconCache.has(key)) {
    const icon =
      status === MARKER_STATUS.GHOST
        ? L.divIcon({
            html: GHOST_SVG,
            className: 'convoy-pin-icon convoy-pin-icon--ghost',
            iconSize: [28, 32],
            iconAnchor: [14, 16],
            popupAnchor: [0, -16],
            tooltipAnchor: [0, -16],
          })
        : L.divIcon({
            html: pinSvg(status, isLead),
            className: `convoy-pin-icon convoy-pin-icon--${status}${isLead ? ' convoy-pin-icon--lead' : ''}`,
            iconSize: [26, 38],
            iconAnchor: [13, 38],
            popupAnchor: [0, -34],
            tooltipAnchor: [0, -34],
          });
    iconCache.set(key, icon);
  }
  return iconCache.get(key);
}

function GhostGlyph() {
  return (
    <svg width="14" height="16" viewBox="0 0 28 32" aria-hidden="true">
      <path d={GHOST_PATH} fill="#c4b5fd" stroke="#5b21b6" strokeWidth="2" />
      <circle cx="10.5" cy="13" r="2.4" fill="#2e1065" />
      <circle cx="17.5" cy="13" r="2.4" fill="#2e1065" />
    </svg>
  );
}

/* ---------------------------------------------------------------- popup */

const formatTime = (ms) => (ms == null ? '—' : new Date(ms).toLocaleTimeString());
const formatCoord = (n) => n.toFixed(5);

function VehiclePopup({ marker }) {
  const { member, status, isLead, isLastKnown, position, recordedAtMs, lastKnownAtMs, name } = marker;
  const speed = toFiniteNumber(member.speed_kmh);
  const heading = toFiniteNumber(member.heading);
  const distance = toFiniteNumber(member.distance_to_leader_km);

  return (
    <div className="cm-popup">
      <div className="cm-popup-title">
        {name}
        {isLead && <span className="cm-lead-tag">LEAD</span>}
      </div>
      <span className={`cm-badge cm-badge--${status}`}>
        {STATUS_LABEL[status]}
        {isLastKnown ? ' · last known' : ''}
      </span>

      {isLastKnown && (
        <p className="cm-popup-note">
          Ghost Mode is on. This is the last position seen before the vehicle went hidden, not its live location.
        </p>
      )}

      <dl className="cm-rows">
        <dt>Speed</dt>
        <dd>{speed !== null ? `${speed} km/h` : '—'}</dd>

        {heading !== null && (
          <>
            <dt>Heading</dt>
            <dd>{Math.round(heading)}°</dd>
          </>
        )}

        <dt>Lead vehicle</dt>
        <dd>{isLead ? 'Yes' : 'No'}</dd>

        {/* Distance is withheld for Ghost vehicles: it would leak the location they chose to hide. */}
        {!isLead && !isLastKnown && (
          <>
            <dt>From leader</dt>
            <dd>{distance !== null ? formatDistance(distance) : '—'}</dd>
          </>
        )}

        <dt>Status field</dt>
        <dd>{member.location_status || '—'}</dd>

        <dt>{isLastKnown ? 'Last seen' : 'Last ping'}</dt>
        <dd>{formatTime(isLastKnown ? lastKnownAtMs : recordedAtMs)}</dd>

        <dt>{isLastKnown ? 'Last position' : 'Position'}</dt>
        <dd>
          {formatCoord(position[0])}, {formatCoord(position[1])}
        </dd>
      </dl>
    </div>
  );
}

function DestinationPopup({ destination, route }) {
  return (
    <div className="cm-popup">
      <div className="cm-popup-title">
        {destination.name}
        <span className="cm-dest-tag">DESTINATION</span>
      </div>

      {destination.tripDestination && destination.tripDestination !== destination.name && (
        <p className="cm-popup-dest-sub">{destination.tripDestination}</p>
      )}

      {route?.status === 'straight_line' && (
        <p className="cm-popup-fallback-note">{route.label}</p>
      )}

      <dl className="cm-rows">
        <dt>Coordinates</dt>
        <dd>
          {formatCoord(destination.position[0])}, {formatCoord(destination.position[1])}
        </dd>

        {route?.status === 'osrm' && (
          <>
            <dt>Route</dt>
            <dd>{route.label}</dd>
            {route.distanceText && (
              <>
                <dt>Distance</dt>
                <dd>{route.distanceText}</dd>
              </>
            )}
            {route.durationText && (
              <>
                <dt>Est. Drive</dt>
                <dd>{route.durationText}</dd>
              </>
            )}
          </>
        )}
      </dl>
    </div>
  );
}

function SosPopup({ marker }) {
  const triggeredAt = marker.createdAt ? new Date(marker.createdAt).toLocaleTimeString() : '—';
  return (
    <div className="cm-popup cm-popup--sos">
      <div className="cm-popup-title">
        {marker.userName}
        <span className="cm-sos-tag">SOS #{marker.id}</span>
      </div>
      <span className="cm-badge cm-badge--sos">{String(marker.status || 'active').toUpperCase()}</span>
      <p className="cm-popup-sos-msg">{marker.message}</p>
      <dl className="cm-rows">
        <dt>Triggered</dt>
        <dd>{triggeredAt}</dd>
        <dt>Coordinates</dt>
        <dd>
          {formatCoord(marker.position[0])}, {formatCoord(marker.position[1])}
        </dd>
      </dl>
    </div>
  );
}

/* ------------------------------------------------------- view controller */

/**
 * Fits the map to the vehicles, route, and destination without fighting the user:
 *  - fits once when the first point appears (and again when the container gets a real size);
 *  - resets fit when fitResetKey changes (e.g. a new trip destination);
 *  - afterwards only re-fits if a point drifts out of view AND the user has not
 *    panned, zoomed or opened a popup since the last fit;
 *  - `fitRef.current()` (the "Fit convoy" button) re-fits and turns following back on.
 * Programmatic moves use animate:false so they finish synchronously and can be told
 * apart from user gestures (zoomstart / dragstart).
 */
function ViewController({ points, fitRef, fitResetKey = '' }) {
  const map = useMap();
  const pointsRef = useRef(points);
  const fittedRef = useRef(false);
  const followRef = useRef(true);
  const programmaticRef = useRef(false);
  pointsRef.current = points;

  useEffect(() => {
    fittedRef.current = false;
    followRef.current = true;
  }, [fitResetKey]);

  const fitToPoints = useCallback(() => {
    const pts = pointsRef.current;
    if (!pts.length) return false;
    const size = map.getSize();
    const hasSize = size.x > 0 && size.y > 0;
    programmaticRef.current = true;
    try {
      if (pts.length === 1) {
        map.setView(pts[0], SINGLE_VEHICLE_ZOOM, { animate: false });
      } else {
        const bounds = L.latLngBounds(pts);
        if (hasSize) {
          map.fitBounds(bounds, { padding: FIT_PADDING, maxZoom: MAX_FIT_ZOOM, animate: false });
        } else {
          // Hidden / zero-size container (e.g. inactive tab): fitBounds would compute NaN. Centre now, fit later.
          map.setView(bounds.getCenter(), 13, { animate: false });
        }
      }
    } finally {
      programmaticRef.current = false;
    }
    return hasSize;
  }, [map]);

  useEffect(() => {
    fitRef.current = () => {
      followRef.current = true;
      fittedRef.current = fitToPoints();
    };
    return () => {
      fitRef.current = null;
    };
  }, [fitRef, fitToPoints]);

  useEffect(() => {
    const onUserInteraction = () => {
      if (!programmaticRef.current) followRef.current = false;
    };
    map.on('dragstart zoomstart popupopen', onUserInteraction);
    return () => {
      map.off('dragstart zoomstart popupopen', onUserInteraction);
    };
  }, [map]);

  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => {
      map.invalidateSize({ animate: false });
      if (!fittedRef.current) fittedRef.current = fitToPoints();
    });
    observer.observe(map.getContainer());
    return () => observer.disconnect();
  }, [map, fitToPoints]);

  useEffect(() => {
    if (!points.length) return;
    if (!fittedRef.current) {
      fittedRef.current = fitToPoints();
      return;
    }
    if (!followRef.current) return;
    const size = map.getSize();
    if (size.x <= 0 || size.y <= 0) return;
    const comfortZone = map.getBounds().pad(-0.1);
    if (points.some((p) => !comfortZone.contains(p))) fitToPoints();
  }, [points, map, fitToPoints]);

  return null;
}

/* ------------------------------------------------------------ component */

export default function ConvoyMap({
  members,
  leaderId = null,
  staleAfterMs = DEFAULT_STALE_AFTER_MS,
  destination = null,
  route = null,
  sosAlerts = [],
  simulateTimeout = false,
  onToggleSimulateTimeout = null,
}) {
  const fitRef = useRef(null);
  // Bumped by a single timeout when a fresh marker is due to turn stale (see effect below).
  const [staleTick, setStaleTick] = useState(0);

  const { markers, unplotted, counts } = useMemo(
    () =>
      buildMapEntries(members, {
        leaderId,
        now: Date.now(),
        staleAfterMs,
      }),
    // staleTick is not read inside, it only forces a recompute so freshness is re-evaluated.
    [members, leaderId, staleAfterMs, staleTick]
  );

  const routePositions = useMemo(
    () => (Array.isArray(route?.positions) && route.positions.length >= 2 ? route.positions : []),
    [route]
  );

  const destinationPosition = useMemo(
    () =>
      Array.isArray(destination?.position) && destination.position.length === 2
        ? destination.position
        : null,
    [destination]
  );

  const sosMarkers = useMemo(() => buildSosMapMarkers(sosAlerts), [sosAlerts]);

  const points = useMemo(() => {
    const combined = markers.map((m) => m.position);
    if (sosMarkers.length > 0) {
      combined.push(...sosMarkers.map((s) => s.position));
    }
    if (destinationPosition) combined.push(destinationPosition);
    if (routePositions.length >= 2) {
      combined.push(...routePositions);
    }
    return combined;
  }, [markers, sosMarkers, destinationPosition, routePositions]);

  const fitResetKey = destinationPosition ? `${destinationPosition[0]},${destinationPosition[1]}` : '';

  // Not a polling loop: one timeout aimed at the next moment a marker becomes stale.
  useEffect(() => {
    const nextStaleAt = getNextStaleAt(markers, staleAfterMs);
    if (nextStaleAt === null) return undefined;
    const delay = Math.min(Math.max(nextStaleAt - Date.now() + 50, 250), 2_000_000_000);
    const timer = setTimeout(() => setStaleTick((t) => t + 1), delay);
    return () => clearTimeout(timer);
  }, [markers, staleAfterMs]);

  // MapContainer only reads center/zoom on mount; ViewController handles everything after.
  const [initialView] = useState(() =>
    markers.length
      ? { center: markers[0].position, zoom: 13 }
      : destinationPosition
      ? { center: destinationPosition, zoom: 13 }
      : EMPTY_VIEW
  );

  const routePathOptions = useMemo(() => {
    if (route?.source === 'straight_line') {
      return {
        color: '#f59e0b',
        weight: 4,
        opacity: 0.9,
        dashArray: '10 8',
      };
    }
    return {
      color: '#38bdf8',
      weight: 5,
      opacity: 0.9,
    };
  }, [route?.source]);

  return (
    <div className="convoy-map-wrap" data-testid="convoy-map">
      {route && (
        <div
          className={`convoy-route-banner convoy-route-banner--${route.status}`}
          role={route.status === 'error' ? 'alert' : 'status'}
          data-testid="convoy-route-banner"
        >
          <div className="convoy-route-banner-main">
            {route.status === 'osrm' && (
              <>
                <span className="convoy-route-badge convoy-route-badge--osrm" data-testid="route-source-badge">
                  {route.label}
                </span>
                <span className="convoy-route-meta">
                  {destination?.name ? `To ${destination.name}` : 'To destination'}
                  {route.distanceText ? ` · ${route.distanceText}` : ''}
                  {route.durationText ? ` · ${route.durationText}` : ''}
                </span>
              </>
            )}

            {route.status === 'straight_line' && (
              <>
                <span className="convoy-route-badge convoy-route-badge--fallback" data-testid="route-fallback-label">
                  {route.label}
                </span>
                {import.meta.env.DEV && route.isSimulatedTimeout && (
                  <span className="convoy-route-sim-tag" data-testid="route-simulated-tag">
                    Simulated timeout (dev demo)
                  </span>
                )}
              </>
            )}

            {route.status !== 'osrm' && route.status !== 'straight_line' && (
              <span className="convoy-route-message">{route.message}</span>
            )}
          </div>

          {import.meta.env.DEV && typeof onToggleSimulateTimeout === 'function' && destinationPosition && (
            <button
              type="button"
              className={`convoy-route-demo-btn ${simulateTimeout ? 'active' : ''}`}
              onClick={onToggleSimulateTimeout}
              disabled={!simulateTimeout && (route.status === 'missing_origin' || route.status === 'missing_destination')}
              data-testid="simulate-timeout-toggle"
              title="Development-only toggle to demonstrate straight-line fallback for the same destination"
            >
              {simulateTimeout ? 'Use OSRM Route (Dev)' : 'Simulate OSRM Timeout (Dev)'}
            </button>
          )}
        </div>
      )}

      <div className="convoy-map-frame">
        <MapContainer
          className="convoy-map"
          style={{ height: '100%', width: '100%' }}
          center={initialView.center}
          zoom={initialView.zoom}
          maxZoom={19}
          minZoom={3}
        >
          <TileLayer url={OSM_TILE_URL} attribution={OSM_ATTRIBUTION} maxZoom={19} />
          <ViewController points={points} fitRef={fitRef} fitResetKey={fitResetKey} />

          {routePositions.length >= 2 && (
            <Polyline
              key={`route-${route.source}`}
              positions={routePositions}
              pathOptions={routePathOptions}
            >
              <Tooltip sticky className="convoy-map-label">
                {route.source === 'straight_line' ? route.label : `${route.label}${route.distanceText ? ` (${route.distanceText})` : ''}`}
              </Tooltip>
            </Polyline>
          )}

          {destinationPosition && (
            <Marker
              key={`destination-${destinationPosition[0]}-${destinationPosition[1]}`}
              position={destinationPosition}
              icon={getDestinationIcon()}
              zIndexOffset={900}
              title={`Destination: ${destination.name}`}
            >
              <Tooltip permanent direction="top" className="convoy-map-label convoy-map-label--destination">
                Destination: {destination.name}
              </Tooltip>
              <Popup className="convoy-map-popup" minWidth={210}>
                <DestinationPopup destination={destination} route={route} />
              </Popup>
            </Marker>
          )}

          {markers.map((m) => (
            <Marker
              key={m.id}
              position={m.position}
              icon={getMarkerIcon(m.status, m.isLead)}
              zIndexOffset={m.isLead ? 1000 : m.status === MARKER_STATUS.GHOST ? -500 : 0}
              title={m.isLastKnown ? `${m.name} (ghost, last known position)` : m.name}
            >
              <Tooltip permanent direction="top" className="convoy-map-label">
                {m.isLead ? `${m.name} ★` : m.name}
                {m.isLastKnown ? ' (last known)' : ''}
              </Tooltip>
              <Popup className="convoy-map-popup" minWidth={210}>
                <VehiclePopup marker={m} />
              </Popup>
            </Marker>
          ))}

          {sosMarkers.map((s) => (
            <Marker
              key={`sos-${s.id}`}
              position={s.position}
              icon={getSosIcon()}
              zIndexOffset={1500}
              title={`SOS #${s.id}: ${s.userName}`}
            >
              <Tooltip permanent direction="top" className="convoy-map-label convoy-map-label--sos">
                🚨 SOS: {s.userName}
              </Tooltip>
              <Popup className="convoy-map-popup" minWidth={220}>
                <SosPopup marker={s} />
              </Popup>
            </Marker>
          ))}
        </MapContainer>

        <button
          type="button"
          className="convoy-map-fit"
          onClick={() => fitRef.current && fitRef.current()}
          disabled={points.length === 0}
          title="Fit convoy and route in view"
          aria-label="Fit convoy and route in view"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
          </svg>
          Fit convoy
        </button>

        {markers.length === 0 && sosMarkers.length === 0 && !destinationPosition && routePositions.length === 0 && (
          <div className="convoy-map-empty" role="status">
            <strong>No vehicle locations yet</strong>
            <span>Start “Simulate Drive” or “Share GPS” to see vehicles on the map.</span>
          </div>
        )}

        {markers.length === 0 && destinationPosition && (
          <div className="convoy-map-hint-pill" role="status">
            Showing trip destination — share GPS or start simulation to plot convoy route
          </div>
        )}
      </div>

      <div className="radar-legend convoy-map-legend">
        <div className="legend-item">
          <span className="legend-dot" style={{ background: '#22c55e' }} />
          <span>Fresh ({counts.fresh})</span>
        </div>
        <div className="legend-item">
          <span className="legend-dot" style={{ background: '#facc15' }} />
          <span>Stale ({counts.stale})</span>
        </div>
        <div className="legend-item">
          <span className="legend-dot" style={{ background: '#e2e8f0', border: '1px solid #64748b' }} />
          <span>Unavailable ({counts.unavailable})</span>
        </div>
        <div className="legend-item">
          <GhostGlyph />
          <span>Ghost ({counts.ghost})</span>
        </div>
        {sosMarkers.length > 0 && (
          <div className="legend-item">
            <span className="legend-dot" style={{ background: '#dc2626', border: '1px solid #fecaca' }} />
            <span>Active SOS ({sosMarkers.length})</span>
          </div>
        )}
        {destinationPosition && (
          <div className="legend-item">
            <span className="legend-dot" style={{ background: '#e11d48', border: '1px solid #881337' }} />
            <span>Destination</span>
          </div>
        )}
        {routePositions.length >= 2 && (
          <div className="legend-item">
            <span
              className={`legend-route-line ${route?.source === 'straight_line' ? 'is-fallback' : 'is-osrm'}`}
              aria-hidden="true"
            />
            <span>{route?.source === 'straight_line' ? 'Straight-line fallback' : 'Road route'}</span>
          </div>
        )}
      </div>

      {unplotted.length > 0 && (
        <div className="convoy-map-note">
          Not on map:{' '}
          {unplotted
            .map((u) => `${u.name} (${u.status === MARKER_STATUS.GHOST ? 'ghost mode' : 'no valid location'})`)
            .join(', ')}
        </div>
      )}
    </div>
  );
}
