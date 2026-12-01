import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  FALLBACK_ROUTE_LABEL,
  ROAD_ROUTE_LABEL,
  buildRouteRenderState,
  buildSimulatedTimeoutRouteResponse,
  convertGeoJsonLineStringToLatLngs,
  formatRouteDistance,
  formatRouteDuration,
  resolveRouteOrigin,
  resolveTripDestination,
} from './tripRouteUtils.js';

describe('tripRouteUtils', () => {
  const now = Date.parse('2026-11-30T12:00:00Z');
  const isoAgo = (ms) => new Date(now - ms).toISOString();

  describe('resolveTripDestination', () => {
    it('returns validated meeting-point coordinates and name', () => {
      const dest = resolveTripDestination({
        destination: 'Goa',
        meeting_point_name: 'Panaji Bus Stand',
        meeting_point_lat: 15.4909,
        meeting_point_lng: 73.8278,
      });

      assert.deepEqual(dest, {
        latitude: 15.4909,
        longitude: 73.8278,
        position: [15.4909, 73.8278],
        name: 'Panaji Bus Stand',
        tripDestination: 'Goa',
      });
    });

    it('falls back to trip.destination when meeting_point_name is blank', () => {
      const dest = resolveTripDestination({
        destination: 'Goa',
        meeting_point_name: '   ',
        meeting_point_lat: '15.4909',
        meeting_point_lng: '73.8278',
      });

      assert.equal(dest.name, 'Goa');
      assert.deepEqual(dest.position, [15.4909, 73.8278]);
    });

    it('returns null when meeting-point coordinates are missing or invalid (never geocodes text)', () => {
      assert.equal(resolveTripDestination({ destination: 'Goa' }), null);
      assert.equal(
        resolveTripDestination({
          destination: 'Goa',
          meeting_point_lat: null,
          meeting_point_lng: 73.8278,
        }),
        null
      );
      assert.equal(
        resolveTripDestination({
          destination: 'Goa',
          meeting_point_lat: 0,
          meeting_point_lng: 0,
        }),
        null
      );
      assert.equal(
        resolveTripDestination({
          destination: 'Goa',
          meeting_point_lat: 95,
          meeting_point_lng: 73.8278,
        }),
        null
      );
    });
  });

  describe('resolveRouteOrigin', () => {
    it('prefers the current user live location over the convoy leader', () => {
      const members = [
        {
          user_id: 1,
          name: 'Leader',
          is_lead: true,
          latitude: 15.3,
          longitude: 74.1,
          recorded_at: isoAgo(5_000),
          location_status: 'fresh',
        },
        {
          user_id: 2,
          name: 'Current User',
          latitude: 15.2,
          longitude: 74.0,
          recorded_at: isoAgo(5_000),
          location_status: 'fresh',
        },
      ];

      const result = resolveRouteOrigin(members, { currentUserId: 2, now });
      assert.equal(result.reason, 'ok');
      assert.deepEqual(result.origin, {
        latitude: 15.2,
        longitude: 74.0,
        sourceType: 'current_user',
        memberId: '2',
        memberName: 'Current User',
      });
    });

    it('falls back to convoy leader when current user is in Ghost Mode or unavailable', () => {
      const members = [
        {
          user_id: 'sim-car-1',
          name: 'Lead Car',
          is_lead: true,
          latitude: 15.2993,
          longitude: 74.124,
          recorded_at: isoAgo(3_000),
          location_status: 'fresh',
        },
        {
          user_id: 2,
          name: 'Current User',
          latitude: 15.2,
          longitude: 74.0,
          is_ghost_mode: true,
          location_status: 'hidden',
          recorded_at: isoAgo(3_000),
        },
      ];

      const result = resolveRouteOrigin(members, { currentUserId: 2, now });
      assert.equal(result.reason, 'ok');
      assert.equal(result.origin.sourceType, 'convoy_leader');
      assert.equal(result.origin.latitude, 15.2993);
      assert.equal(result.origin.longitude, 74.124);
    });

    it('rejects stale, ghost, and unavailable coordinates instead of treating them as live', () => {
      const staleOnly = [
        {
          user_id: 1,
          name: 'Leader',
          is_lead: true,
          latitude: 15.3,
          longitude: 74.1,
          recorded_at: isoAgo(120_000),
          location_status: 'stale',
        },
      ];
      const staleResult = resolveRouteOrigin(staleOnly, { currentUserId: 1, now });
      assert.equal(staleResult.origin, null);
      assert.equal(staleResult.reason, 'stale_only');

      const ghostOnly = [
        {
          user_id: 1,
          name: 'Leader',
          is_lead: true,
          latitude: 15.3,
          longitude: 74.1,
          is_ghost_mode: true,
          recorded_at: isoAgo(5_000),
        },
      ];
      const ghostResult = resolveRouteOrigin(ghostOnly, { currentUserId: 1, now });
      assert.equal(ghostResult.origin, null);
      assert.equal(ghostResult.reason, 'ghost_only');
    });

    it('follows ConvoyTracker leader selection instead of automatically selecting the trip host', () => {
      const members = [
        {
          user_id: 1,
          name: 'Trip Host',
          latitude: 15.1,
          longitude: 73.9,
          speed_kmh: 25,
          recorded_at: isoAgo(5_000),
          location_status: 'fresh',
        },
        {
          user_id: 2,
          name: 'Current User',
          latitude: null,
          longitude: null,
          location_status: 'unavailable',
        },
        {
          user_id: 3,
          name: 'Actual Convoy Leader',
          latitude: 15.35,
          longitude: 74.15,
          speed_kmh: 82,
          recorded_at: isoAgo(5_000),
          location_status: 'fresh',
        },
      ];

      const result = resolveRouteOrigin(members, { currentUserId: 2, now });
      assert.equal(result.reason, 'ok');
      assert.deepEqual(result.origin, {
        latitude: 15.35,
        longitude: 74.15,
        sourceType: 'convoy_leader',
        memberId: '3',
        memberName: 'Actual Convoy Leader',
      });
    });

    it('falls back to the fastest valid vehicle when a designated leader is in Ghost Mode', () => {
      const members = [
        {
          user_id: 'sim-car-1',
          name: 'Lead Car',
          is_lead: true,
          latitude: null,
          longitude: null,
          is_ghost_mode: true,
          location_status: 'hidden',
          speed_kmh: 90,
          recorded_at: isoAgo(3_000),
        },
        {
          user_id: 'sim-car-2',
          name: 'Car 2',
          is_lead: false,
          latitude: 15.31,
          longitude: 74.13,
          speed_kmh: 74,
          recorded_at: isoAgo(3_000),
          location_status: 'fresh',
        },
      ];

      const result = resolveRouteOrigin(members, { currentUserId: 99, now });
      assert.equal(result.reason, 'ok');
      assert.equal(result.origin.memberId, 'sim-car-2');
      assert.equal(result.origin.latitude, 15.31);
      assert.equal(result.origin.longitude, 74.13);
    });
  });

  describe('convertGeoJsonLineStringToLatLngs', () => {
    it('converts GeoJSON [longitude, latitude] into Leaflet [latitude, longitude]', () => {
      const converted = convertGeoJsonLineStringToLatLngs({
        type: 'LineString',
        coordinates: [
          [72.5714, 23.0225],
          [72.573, 23.023],
        ],
      });

      assert.deepEqual(converted, [
        [23.0225, 72.5714],
        [23.023, 72.573],
      ]);
    });

    it('returns empty array for invalid, non-LineString, or incomplete geometries', () => {
      assert.deepEqual(convertGeoJsonLineStringToLatLngs(null), []);
      assert.deepEqual(
        convertGeoJsonLineStringToLatLngs({ type: 'Point', coordinates: [72.57, 23.02] }),
        []
      );
      assert.deepEqual(
        convertGeoJsonLineStringToLatLngs({ type: 'LineString', coordinates: [[72.57, 23.02]] }),
        []
      );
      assert.deepEqual(
        convertGeoJsonLineStringToLatLngs({
          type: 'LineString',
          coordinates: [
            [72.57, 23.02],
            [181, 23.03],
          ],
        }),
        []
      );
    });
  });

  describe('buildRouteRenderState (both render paths and edge states)', () => {
    it('renders successful OSRM road route without fallback warning', () => {
      const state = buildRouteRenderState(
        {
          source: 'osrm',
          geometry: {
            type: 'LineString',
            coordinates: [
              [74.124, 15.2993],
              [73.98, 15.39],
              [73.8278, 15.4909],
            ],
          },
          distance_m: 42350,
          duration_s: 3120,
        },
        { hasDestination: true, hasOrigin: true }
      );

      assert.equal(state.status, 'osrm');
      assert.equal(state.source, 'osrm');
      assert.equal(state.isFallback, false);
      assert.equal(state.label, ROAD_ROUTE_LABEL);
      assert.equal(state.distanceText, '42.4 km');
      assert.equal(state.durationText, '52 min');
      assert.deepEqual(state.positions, [
        [15.2993, 74.124],
        [15.39, 73.98],
        [15.4909, 73.8278],
      ]);
    });

    it('renders straight_line fallback with explicit fallback label and omits unavailable metrics', () => {
      const state = buildRouteRenderState(
        {
          source: 'straight_line',
          geometry: {
            type: 'LineString',
            coordinates: [
              [74.124, 15.2993],
              [73.8278, 15.4909],
            ],
          },
          distance_m: null,
          duration_s: null,
        },
        { hasDestination: true, hasOrigin: true }
      );

      assert.equal(state.status, 'straight_line');
      assert.equal(state.source, 'straight_line');
      assert.equal(state.isFallback, true);
      assert.equal(state.label, FALLBACK_ROUTE_LABEL);
      assert.equal(state.distanceText, null);
      assert.equal(state.durationText, null);
      assert.deepEqual(state.positions, [
        [15.2993, 74.124],
        [15.4909, 73.8278],
      ]);
    });

    it('distinguishes unexpected API errors from valid straight_line fallback responses', () => {
      const errorState = buildRouteRenderState(null, {
        hasDestination: true,
        hasOrigin: true,
        error: { message: 'Network Error' },
      });

      assert.equal(errorState.status, 'error');
      assert.equal(errorState.isFallback, false);
      assert.equal(errorState.source, null);
      assert.deepEqual(errorState.positions, []);
      assert.ok(errorState.message.includes('Network Error'));
    });

    it('handles missing destination, missing origin, loading, and invalid geometry', () => {
      assert.equal(
        buildRouteRenderState(null, { hasDestination: false, hasOrigin: true }).status,
        'missing_destination'
      );
      assert.equal(
        buildRouteRenderState(null, { hasDestination: true, hasOrigin: false }).status,
        'missing_origin'
      );
      assert.equal(
        buildRouteRenderState(null, { hasDestination: true, hasOrigin: true, isLoading: true }).status,
        'loading'
      );
      assert.equal(
        buildRouteRenderState(
          { source: 'osrm', geometry: { type: 'LineString', coordinates: [] } },
          { hasDestination: true, hasOrigin: true }
        ).status,
        'invalid_geometry'
      );
    });
  });

  describe('buildSimulatedTimeoutRouteResponse (pair demo parity)', () => {
    it('produces straight_line response keeping identical origin and destination coordinates', () => {
      const origin = { latitude: 15.2993, longitude: 74.124 };
      const destination = { latitude: 15.4909, longitude: 73.8278, position: [15.4909, 73.8278] };

      const simulated = buildSimulatedTimeoutRouteResponse(origin, destination);
      const renderState = buildRouteRenderState(simulated, {
        hasDestination: true,
        hasOrigin: true,
        isSimulatedTimeout: true,
      });

      assert.equal(simulated.source, 'straight_line');
      assert.equal(renderState.status, 'straight_line');
      assert.equal(renderState.isFallback, true);
      assert.equal(renderState.isSimulatedTimeout, true);
      assert.equal(renderState.label, FALLBACK_ROUTE_LABEL);
      assert.deepEqual(renderState.positions, [
        [15.2993, 74.124],
        [15.4909, 73.8278],
      ]);
      // Destination endpoint matches the destination marker position identically.
      assert.deepEqual(renderState.positions[1], destination.position);
    });
  });

  describe('formatRouteDistance and formatRouteDuration', () => {
    it('formats positive values and rejects null/negative values', () => {
      assert.equal(formatRouteDistance(850), '850 m');
      assert.equal(formatRouteDistance(12340), '12.3 km');
      assert.equal(formatRouteDistance(null), null);
      assert.equal(formatRouteDistance(-5), null);

      assert.equal(formatRouteDuration(25), '< 1 min');
      assert.equal(formatRouteDuration(900), '15 min');
      assert.equal(formatRouteDuration(5400), '1h 30m');
      assert.equal(formatRouteDuration(null), null);
    });
  });
});
