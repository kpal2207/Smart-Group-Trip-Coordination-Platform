import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getItineraryLegs, loadItineraryEstimates } from './itineraryDrive.js';

test('does not skip an unlocated stop when estimating adjacent legs', async () => {
  const legs = getItineraryLegs([
    { id: 1, latitude: 15.49, longitude: 73.83 },
    { id: 2 },
    { id: 3, latitude: 15.50, longitude: 73.90 },
  ]);
  assert.deepEqual(legs.map(({ fromId, toId }) => [fromId, toId]), [[1, 2], [2, 3]]);
  const estimates = await loadItineraryEstimates(legs, () => assert.fail('The route API should not be called'));
  for (const estimate of Object.values(estimates)) assert.match(estimate, /no coordinates/);
});

test('labels routed distances, straight-line fallbacks, and failed requests separately', async () => {
  const legs = getItineraryLegs([15.49, 15.50, 15.51, 15.52].map((latitude, id) => ({
    id, latitude, longitude: 73.83,
  })));
  const estimates = await loadItineraryEstimates(legs, async (origin) => {
    if (origin.latitude === 15.49) return { data: { source: 'osrm', distance_m: 2500, duration_s: 300 } };
    if (origin.latitude === 15.50) return { data: { source: 'straight_line' } };
    throw new Error('Network unavailable');
  });
  assert.equal(estimates[0], '2.5 km · 5 min · road estimate');
  assert.match(estimates[1], /straight line · drive time unavailable/);
  assert.equal(estimates[2], 'Road estimate unavailable.');
});
