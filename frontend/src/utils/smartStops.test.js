import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { buildSmartStops, SMART_STOP_CATEGORIES } from './smartStops.js';

describe('Smart Stops suggestions', () => {
  it('returns empty list when trip has no valid meeting-point coordinates', () => {
    assert.deepEqual(buildSmartStops({ trip: { destination: 'Goa' } }), []);
  });

  it('builds regroup, fuel, and arrival stops when origin and destination are far apart', () => {
    const stops = buildSmartStops({
      trip: {
        destination: 'Goa',
        meeting_point_name: 'Panaji Bus Stand',
        meeting_point_lat: 15.4909,
        meeting_point_lng: 73.8278,
      },
      origin: { latitude: 15.1, longitude: 74.0 },
    });

    assert.equal(stops.length, 3);
    assert.equal(stops[0].category, SMART_STOP_CATEGORIES.REGROUP);
    assert.equal(stops[1].category, SMART_STOP_CATEGORIES.FUEL);
    assert.equal(stops[2].category, SMART_STOP_CATEGORIES.REST);
    assert.match(stops[2].name, /Panaji Bus Stand/);
  });
});
