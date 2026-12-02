import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  formatPingAge,
  formatMemberGlanceStatus,
  formatMemberGlanceDistance,
  formatRsvpDeadline,
  buildTripGlanceSummary,
  validateMeetingPointInput,
} from './tripOverview.js';
import { resolveTripDestination } from './tripRouteUtils.js';

describe('Sprint 3 Trip Overview & Glance Card Utilities', () => {
  const baseNow = new Date('2026-11-29T12:00:00Z');
  const agoIso = (seconds) => new Date(baseNow.getTime() - seconds * 1000).toISOString();

  describe('formatPingAge', () => {
    it('formats seconds, minutes, and hours cleanly', () => {
      assert.equal(formatPingAge(agoIso(15), baseNow), '15s ago');
      assert.equal(formatPingAge(agoIso(125), baseNow), '2m ago');
      assert.equal(formatPingAge(agoIso(7200), baseNow), '2h ago');
    });

    it('returns null for missing or invalid timestamps', () => {
      assert.equal(formatPingAge(null, baseNow), null);
      assert.equal(formatPingAge('not-a-date', baseNow), null);
    });
  });

  describe('formatMemberGlanceStatus', () => {
    it('formats fresh, stale, unavailable, and hidden (Ghost) states accurately', () => {
      const fresh = formatMemberGlanceStatus(
        { user_id: 1, latitude: 15.3, longitude: 74.1, recorded_at: agoIso(20), is_ghost_mode: false },
        baseNow
      );
      assert.equal(fresh.status, 'fresh');
      assert.equal(fresh.label, 'Fresh');
      assert.equal(fresh.detail, 'Updated 20s ago');

      const stale = formatMemberGlanceStatus(
        { user_id: 2, latitude: 15.3, longitude: 74.1, recorded_at: agoIso(150), is_ghost_mode: false },
        baseNow
      );
      assert.equal(stale.status, 'stale');
      assert.equal(stale.label, 'Stale');
      assert.equal(stale.detail, 'Updated 2m ago');

      const expired = formatMemberGlanceStatus(
        { user_id: 3, latitude: 15.3, longitude: 74.1, recorded_at: agoIso(360), is_ghost_mode: false },
        baseNow
      );
      assert.equal(expired.status, 'unavailable');
      assert.equal(expired.label, 'Unavailable');
      assert.equal(expired.detail, 'Last seen 6m ago (expired)');

      const missing = formatMemberGlanceStatus(
        { user_id: 4, latitude: null, longitude: null, is_ghost_mode: false },
        baseNow
      );
      assert.equal(missing.status, 'unavailable');
      assert.equal(missing.detail, 'No GPS signal');

      const ghost = formatMemberGlanceStatus(
        { user_id: 5, latitude: null, longitude: null, is_ghost_mode: true },
        baseNow
      );
      assert.equal(ghost.status, 'hidden');
      assert.equal(ghost.label, 'Ghost');
      assert.equal(ghost.detail, 'Location hidden');
    });
  });

  describe('formatMemberGlanceDistance', () => {
    const leader = {
      user_id: 1,
      name: 'Lead',
      latitude: 15.3000,
      longitude: 74.1200,
      recorded_at: agoIso(10),
      is_ghost_mode: false,
      is_lead: true,
    };

    it('formats fresh distance, stale distance, missing position, and ghost mode safely', () => {
      assert.equal(formatMemberGlanceDistance(leader, leader, baseNow), 'Lead vehicle (0 m)');

      const freshFollower = {
        user_id: 2,
        latitude: 15.3045,
        longitude: 74.1200,
        recorded_at: agoIso(15),
        is_ghost_mode: false,
      };
      const freshDist = formatMemberGlanceDistance(freshFollower, leader, baseNow);
      assert.equal(freshDist, '500 m');

      const staleFollower = {
        user_id: 3,
        latitude: 15.3180,
        longitude: 74.1200,
        recorded_at: agoIso(120),
        is_ghost_mode: false,
      };
      const staleDist = formatMemberGlanceDistance(staleFollower, leader, baseNow);
      assert.ok(staleDist.endsWith('(stale)'));
      assert.equal(staleDist, '2.0 km (stale)');

      const missingPos = {
        user_id: 4,
        latitude: null,
        longitude: null,
        recorded_at: agoIso(10),
        is_ghost_mode: false,
      };
      assert.equal(formatMemberGlanceDistance(missingPos, leader, baseNow), 'Position unavailable');

      const expiredPos = {
        user_id: 5,
        latitude: 15.3100,
        longitude: 74.1200,
        recorded_at: agoIso(400),
        is_ghost_mode: false,
      };
      assert.equal(formatMemberGlanceDistance(expiredPos, leader, baseNow), 'Position unavailable');

      const ghostPos = {
        user_id: 6,
        latitude: 15.3100,
        longitude: 74.1200,
        recorded_at: agoIso(10),
        is_ghost_mode: true,
      };
      assert.equal(formatMemberGlanceDistance(ghostPos, leader, baseNow), 'Hidden (Ghost Mode)');
    });
  });

  describe('formatRsvpDeadline', () => {
    it('detects open, closed, and unset deadlines', () => {
      assert.equal(formatRsvpDeadline(null, baseNow).hasDeadline, false);

      const open = formatRsvpDeadline(new Date(baseNow.getTime() + 3600_000).toISOString(), baseNow);
      assert.equal(open.hasDeadline, true);
      assert.equal(open.isPassed, false);
      assert.ok(open.label.startsWith('Due '));

      const closed = formatRsvpDeadline(new Date(baseNow.getTime() - 3600_000).toISOString(), baseNow);
      assert.equal(closed.hasDeadline, true);
      assert.equal(closed.isPassed, true);
      assert.ok(closed.label.startsWith('Closed '));
    });
  });

  describe('buildTripGlanceSummary', () => {
    it('aggregates RSVP counts and convoy stale/missing/ghost snapshots', () => {
      const convoyMembers = [
        { user_id: 1, name: 'Car 1', latitude: 15.3, longitude: 74.12, speed_kmh: 80, recorded_at: agoIso(10), is_ghost_mode: false, is_lead: true },
        { user_id: 2, name: 'Car 2', latitude: 15.31, longitude: 74.12, speed_kmh: 75, recorded_at: agoIso(120), is_ghost_mode: false },
        { user_id: 3, name: 'Car 3', latitude: null, longitude: null, recorded_at: null, is_ghost_mode: false },
        { user_id: 4, name: 'Car 4', latitude: null, longitude: null, recorded_at: agoIso(5), is_ghost_mode: true },
      ];
      const rsvpSummary = {
        rsvp_deadline: new Date(baseNow.getTime() + 86400_000).toISOString(),
        my_rsvp_status: 'going',
        counts: { total_members: 4, going: 2, maybe: 1, declined: 0, pending: 1 },
      };

      const summary = buildTripGlanceSummary({
        trip: { id: 1 },
        rsvpSummary,
        convoyMembers,
        now: baseNow,
      });

      assert.equal(summary.activeCount, 2); // 1 fresh + 1 stale
      assert.deepEqual(summary.convoyCounts, { fresh: 1, stale: 1, unavailable: 1, hidden: 1 });
      assert.equal(summary.leaderName, 'Car 1');
      assert.equal(summary.rsvpCounts.going, 2);
      assert.equal(summary.memberSnapshots[1].statusInfo.label, 'Stale');
      assert.ok(summary.memberSnapshots[1].distanceLabel.includes('(stale)'));
      assert.equal(summary.memberSnapshots[2].distanceLabel, 'Position unavailable');
      assert.equal(summary.memberSnapshots[3].distanceLabel, 'Hidden (Ghost Mode)');
    });
  });

  describe('validateMeetingPointInput', () => {
    it('rejects blank or whitespace-only coordinates instead of coercing to 0', () => {
      const bothBlank = validateMeetingPointInput('Panaji Station', '', '');
      assert.equal(bothBlank.valid, false);
      assert.match(bothBlank.error, /latitude and longitude are required/i);

      const oneBlank = validateMeetingPointInput('Panaji Station', '15.49', '   ');
      assert.equal(oneBlank.valid, false);
      assert.match(oneBlank.error, /latitude and longitude are required/i);

      const nullCoord = validateMeetingPointInput('Panaji Station', null, '73.82');
      assert.equal(nullCoord.valid, false);
    });

    it('allows explicitly entered 0 for latitude or longitude', () => {
      const equator = validateMeetingPointInput('Equator Stop', '0', '74.12');
      assert.equal(equator.valid, true);
      assert.deepEqual(equator.payload, {
        meeting_point_name: 'Equator Stop',
        meeting_point_lat: 0,
        meeting_point_lng: 74.12,
      });

      const primeMeridian = validateMeetingPointInput('Greenwich', 51.48, 0);
      assert.equal(primeMeridian.valid, true);
      assert.deepEqual(primeMeridian.payload, {
        meeting_point_name: 'Greenwich',
        meeting_point_lat: 51.48,
        meeting_point_lng: 0,
      });
    });

    it('rejects (0, 0) Null Island consistently with route map validation', () => {
      const zeroZero = validateMeetingPointInput('Null Island', '0', '0');
      assert.equal(zeroZero.valid, false);
      assert.match(zeroZero.error, /\(0, 0\)/);
    });

    it('rejects out-of-range coordinates and blank names', () => {
      assert.equal(validateMeetingPointInput('   ', '15.49', '73.82').valid, false);
      assert.equal(validateMeetingPointInput('Bad Lat', '91', '73.82').valid, false);
      assert.equal(validateMeetingPointInput('Bad Lng', '15.49', '-181').valid, false);
    });

    it('preserves validated meeting-point snapshot for ended trips', () => {
      const dest = resolveTripDestination({
        trip_status: 'ended',
        destination: 'Goa',
        meeting_point_name: 'Panaji Ferry Pier',
        meeting_point_lat: 15.5007,
        meeting_point_lng: 73.8275,
      });

      assert.deepEqual(dest, {
        latitude: 15.5007,
        longitude: 73.8275,
        position: [15.5007, 73.8275],
        name: 'Panaji Ferry Pier',
        tripDestination: 'Goa',
      });
    });
  });
});
