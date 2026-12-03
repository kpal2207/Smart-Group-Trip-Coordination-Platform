import assert from 'node:assert/strict';
import test from 'node:test';
import { daysUntilStart, formatTripDates, phaseLabel, sortTripsForDisplay, tripDayNumber, tripPhase } from './tripTiming.js';

const NOW = new Date('2026-06-10T15:00:00Z');
const trip = (start, end, extra = {}) => ({ start_date: start, end_date: end, status: 'active', ...extra });

test('phases follow the backend end-of-trip rule', () => {
  assert.equal(tripPhase(trip('2026-06-08', '2026-06-12'), NOW), 'live');
  assert.equal(tripPhase(trip('2026-06-10', '2026-06-10'), NOW), 'live');
  assert.equal(tripPhase(trip('2026-06-11', '2026-06-12'), NOW), 'upcoming');
  assert.equal(tripPhase(trip('2026-06-01', '2026-06-09'), NOW), 'ended');
  assert.equal(tripPhase(trip('2026-06-08', '2026-06-12', { status: 'ended' }), NOW), 'ended');
});

test('labels explain timing in plain words', () => {
  assert.equal(phaseLabel(trip('2026-06-08', '2026-06-12'), NOW), 'Live · Day 3 of 5');
  assert.equal(phaseLabel(trip('2026-06-11', '2026-06-12'), NOW), 'Starts tomorrow');
  assert.equal(phaseLabel(trip('2026-06-20', '2026-06-22'), NOW), 'In 10 days');
  assert.equal(phaseLabel(trip('2027-06-20', '2027-06-22'), NOW), 'Upcoming');
  assert.equal(phaseLabel(trip('2026-05-01', '2026-05-03'), NOW), 'Ended');
  assert.equal(daysUntilStart(trip('2026-06-13', '2026-06-14'), NOW), 3);
  assert.deepEqual(tripDayNumber(trip('2026-06-10', '2026-06-11'), NOW), { day: 1, total: 2 });
});

test('dates read naturally', () => {
  assert.equal(formatTripDates(trip('2026-06-08', '2026-06-12')), 'Jun 8 – Jun 12, 2026');
  assert.equal(formatTripDates(trip('2026-12-30', '2027-01-02')), 'Dec 30, 2026 – Jan 2, 2027');
  assert.equal(formatTripDates(trip('2026-06-08', '2026-06-08')), 'Jun 8, 2026');
});

test('live trips lead, then the soonest upcoming, then recent history', () => {
  const ordered = sortTripsForDisplay([
    { id: 'old', ...trip('2026-01-01', '2026-01-03') },
    { id: 'later', ...trip('2026-08-01', '2026-08-03') },
    { id: 'live', ...trip('2026-06-09', '2026-06-12') },
    { id: 'soon', ...trip('2026-06-15', '2026-06-16') },
    { id: 'recent', ...trip('2026-05-01', '2026-05-03') },
  ], NOW).map(({ id }) => id);
  assert.deepEqual(ordered, ['live', 'soon', 'later', 'recent', 'old']);
});

test('isTripEnded follows host closure and the UTC end date', async () => {
  const { isTripEnded } = await import('./tripTiming.js');
  const now = new Date('2026-12-03T12:00:00Z');
  assert.equal(isTripEnded({ status: 'ended', start_date: '2026-12-01', end_date: '2027-01-01' }, now), true);
  assert.equal(isTripEnded({ status: 'active', start_date: '2026-11-01', end_date: '2026-12-02' }, now), true);
  assert.equal(isTripEnded({ status: 'active', start_date: '2026-12-01', end_date: '2026-12-03' }, now), false);
  assert.equal(isTripEnded(null, now), false);
});
