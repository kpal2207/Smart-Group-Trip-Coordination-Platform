/**
 * Sprint 3 — Trip Overview, Glance Card & Telemetry Formatting Utilities
 * Pure functions (no React imports) so they can be unit-tested with `node --test`.
 */

import {
  calculateHaversineDistance,
  formatDistance,
  getMemberLocationStatus,
  getValidConvoyVehicles,
} from './geolocation.js';

/**
 * Validates meeting-point form inputs before submitting to PATCH /trips/{id}/meeting-point.
 * Rejects blank/whitespace-only coordinates (preventing Number('') -> 0),
 * while allowing explicitly entered 0 coordinates.
 */
export function validateMeetingPointInput(nameRaw, latRaw, lngRaw) {
  const name = typeof nameRaw === 'string' ? nameRaw.trim() : '';
  if (!name) {
    return { valid: false, error: 'Meeting point name is required.', payload: null };
  }

  const latStr = latRaw === null || latRaw === undefined ? '' : String(latRaw).trim();
  const lngStr = lngRaw === null || lngRaw === undefined ? '' : String(lngRaw).trim();

  if (latStr === '' || lngStr === '') {
    return {
      valid: false,
      error: 'Both latitude and longitude are required.',
      payload: null,
    };
  }

  const lat = Number(latStr);
  const lng = Number(lngStr);

  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    return { valid: false, error: 'Latitude must be between -90 and 90.', payload: null };
  }
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
    return { valid: false, error: 'Longitude must be between -180 and 180.', payload: null };
  }
  if (lat === 0 && lng === 0) {
    return { valid: false, error: 'Coordinates (0, 0) are not a valid meeting point.', payload: null };
  }

  return {
    valid: true,
    error: null,
    payload: {
      meeting_point_name: name,
      meeting_point_lat: lat,
      meeting_point_lng: lng,
    },
  };
}

/**
 * Formats how long ago a telemetry ping was recorded.
 * Returns null if recordedAt is missing or invalid.
 */
export function formatPingAge(recordedAt, now = new Date()) {
  if (!recordedAt) return null;
  const recordedMs = recordedAt instanceof Date ? recordedAt.getTime() : Date.parse(recordedAt);
  if (!Number.isFinite(recordedMs)) return null;
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  const diffSec = Math.max(0, Math.floor((nowMs - recordedMs) / 1000));

  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  return `${diffHours}h ago`;
}

/**
 * Formats a member's location status for the Trip Glance Card.
 * Explicitly distinguishes fresh, stale (with age), unavailable/missing, and hidden (Ghost Mode).
 */
export function formatMemberGlanceStatus(member, now = new Date()) {
  if (!member || typeof member !== 'object') {
    return {
      status: 'unavailable',
      label: 'Unavailable',
      detail: 'No position data',
      tone: 'muted',
    };
  }

  const status = getMemberLocationStatus(member, now);
  const ageText = formatPingAge(member.recorded_at, now);

  if (status === 'hidden') {
    return {
      status: 'hidden',
      label: 'Ghost',
      detail: 'Location hidden',
      tone: 'ghost',
    };
  }

  if (status === 'unavailable') {
    return {
      status: 'unavailable',
      label: 'Unavailable',
      detail: ageText ? `Last seen ${ageText} (expired)` : 'No GPS signal',
      tone: 'muted',
    };
  }

  if (status === 'stale') {
    return {
      status: 'stale',
      label: 'Stale',
      detail: ageText ? `Updated ${ageText}` : 'Signal aging',
      tone: 'warning',
    };
  }

  return {
    status: 'fresh',
    label: 'Fresh',
    detail: ageText ? `Updated ${ageText}` : 'Live',
    tone: 'success',
  };
}

/**
 * Formats distance from the convoy lead vehicle for the Trip Glance Card,
 * safely handling missing, unavailable, hidden, and stale positions.
 */
export function formatMemberGlanceDistance(member, leader = null, now = new Date()) {
  if (!member || typeof member !== 'object') return 'Position unavailable';

  const status = getMemberLocationStatus(member, now);

  if (status === 'hidden') {
    return 'Hidden (Ghost Mode)';
  }

  const hasCoords = member.latitude != null && member.longitude != null;
  if (status === 'unavailable' || !hasCoords) {
    return 'Position unavailable';
  }

  if (leader && member.user_id === leader.user_id) {
    return status === 'stale' ? 'Lead vehicle (stale)' : 'Lead vehicle (0 m)';
  }

  let distKm = typeof member.distance_to_leader_km === 'number' && Number.isFinite(member.distance_to_leader_km)
    ? member.distance_to_leader_km
    : null;

  if (distKm === null && leader && leader.latitude != null && leader.longitude != null) {
    distKm = calculateHaversineDistance(
      { latitude: leader.latitude, longitude: leader.longitude },
      { latitude: member.latitude, longitude: member.longitude }
    );
  }

  if (distKm === null) {
    return status === 'stale' ? 'Distance unavailable (stale)' : 'Awaiting lead position';
  }

  const formatted = formatDistance(distKm);
  return status === 'stale' ? `${formatted} (stale)` : formatted;
}

/**
 * Formats an RSVP deadline timestamp and indicates whether it has passed.
 */
export function formatRsvpDeadline(rsvpDeadline, now = new Date()) {
  if (!rsvpDeadline) {
    return { hasDeadline: false, isPassed: false, label: 'No RSVP deadline set' };
  }
  const deadlineMs = rsvpDeadline instanceof Date ? rsvpDeadline.getTime() : Date.parse(rsvpDeadline);
  if (!Number.isFinite(deadlineMs)) {
    return { hasDeadline: false, isPassed: false, label: 'No RSVP deadline set' };
  }
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  const isPassed = nowMs > deadlineMs;
  const formattedDate = new Date(deadlineMs).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  return {
    hasDeadline: true,
    isPassed,
    label: isPassed ? `Closed (${formattedDate})` : `Due ${formattedDate}`,
  };
}

/**
 * Builds the complete summary object consumed by TripGlanceCard.
 */
export function buildTripGlanceSummary({ trip, rsvpSummary = null, convoyMembers = [], now = new Date() }) {
  const membersList = Array.isArray(convoyMembers) ? convoyMembers : [];
  const validVehicles = getValidConvoyVehicles(membersList, now);

  const designatedLead = validVehicles.find(
    (m) =>
      m.is_lead ||
      m.user_id === 'sim-car-1' ||
      (typeof m.user_id === 'string' && m.user_id.endsWith('sim-car-1')) ||
      m.name?.includes('Lead')
  );
  const sorted = [...validVehicles].sort((a, b) => (b.speed_kmh || 0) - (a.speed_kmh || 0));
  const leader = designatedLead || sorted[0] || null;

  const statusCounts = { fresh: 0, stale: 0, unavailable: 0, hidden: 0 };
  const memberSnapshots = membersList.map((member) => {
    const statusInfo = formatMemberGlanceStatus(member, now);
    statusCounts[statusInfo.status] = (statusCounts[statusInfo.status] || 0) + 1;
    const distanceLabel = formatMemberGlanceDistance(member, leader, now);
    return {
      user_id: member.user_id,
      name: member.name || `Member #${member.user_id}`,
      statusInfo,
      distanceLabel,
      isLeader: Boolean(leader && leader.user_id === member.user_id),
    };
  });

  const deadlineInfo = formatRsvpDeadline(rsvpSummary?.rsvp_deadline ?? trip?.rsvp_deadline, now);

  return {
    rsvpCounts: rsvpSummary?.counts || {
      total_members: 0,
      going: 0,
      maybe: 0,
      declined: 0,
      pending: 0,
    },
    myRsvpStatus: rsvpSummary?.my_rsvp_status || 'pending',
    deadlineInfo,
    convoyCounts: statusCounts,
    activeCount: statusCounts.fresh + statusCounts.stale,
    totalTracked: membersList.length,
    leaderName: leader?.name || null,
    memberSnapshots,
  };
}
