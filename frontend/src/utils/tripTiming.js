/**
 * Trip phase and date presentation shared by cards, the dashboard and the
 * trip workspace. Mirrors the backend rule: a trip has ended when the host
 * ended it or its end date has passed (UTC calendar days).
 */

const DAY_MS = 86_400_000;

function utcDay(value) {
  if (!value) return null;
  const [year, month, day] = String(value).slice(0, 10).split('-').map(Number);
  if (!year || !month || !day) return null;
  return Date.UTC(year, month - 1, day);
}

function todayUtc(now) {
  const date = now instanceof Date ? now : new Date(now);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

export function tripPhase(trip, now = new Date()) {
  if (!trip) return 'upcoming';
  const start = utcDay(trip.start_date);
  const end = utcDay(trip.end_date);
  const today = todayUtc(now);
  if (trip.status === 'ended' || trip.trip_status === 'ended' || (end != null && end < today)) return 'ended';
  if (start != null && start > today) return 'upcoming';
  return 'live';
}

/** The single frontend lifecycle rule (mirrors app.trip_lifecycle on the server). */
export function isTripEnded(trip, now = new Date()) {
  return Boolean(trip) && tripPhase(trip, now) === 'ended';
}

export function daysUntilStart(trip, now = new Date()) {
  const start = utcDay(trip?.start_date);
  return start == null ? null : Math.round((start - todayUtc(now)) / DAY_MS);
}

export function tripDayNumber(trip, now = new Date()) {
  const start = utcDay(trip?.start_date);
  const end = utcDay(trip?.end_date);
  if (start == null || end == null) return null;
  return { day: Math.round((todayUtc(now) - start) / DAY_MS) + 1, total: Math.round((end - start) / DAY_MS) + 1 };
}

export function phaseLabel(trip, now = new Date()) {
  const phase = tripPhase(trip, now);
  if (phase === 'ended') return 'Ended';
  if (phase === 'live') {
    const progress = tripDayNumber(trip, now);
    return progress ? `Live · Day ${progress.day} of ${progress.total}` : 'Live now';
  }
  const days = daysUntilStart(trip, now);
  if (days === 1) return 'Starts tomorrow';
  if (days != null && days <= 60) return `In ${days} days`;
  return 'Upcoming';
}

const monthDay = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const monthDayYear = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

export function formatTripDates(trip) {
  const start = utcDay(trip?.start_date);
  const end = utcDay(trip?.end_date);
  if (start == null) return '';
  if (end == null || end === start) return monthDayYear.format(start);
  const sameYear = new Date(start).getUTCFullYear() === new Date(end).getUTCFullYear();
  return `${(sameYear ? monthDay : monthDayYear).format(start)} – ${monthDayYear.format(end)}`;
}

/** Live trips first, then upcoming by start date, then ended (most recent first). */
export function sortTripsForDisplay(trips = [], now = new Date()) {
  const rank = { live: 0, upcoming: 1, ended: 2 };
  return [...trips].sort((a, b) => {
    const byPhase = rank[tripPhase(a, now)] - rank[tripPhase(b, now)];
    if (byPhase) return byPhase;
    const aStart = utcDay(a.start_date) ?? 0;
    const bStart = utcDay(b.start_date) ?? 0;
    return tripPhase(a, now) === 'ended' ? bStart - aStart : aStart - bStart;
  });
}
