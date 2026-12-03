import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  clearDestinationPhotoCache,
  NEUTRAL_TRAVEL_PHOTO,
  resolveDestinationPhoto,
} from './destinationPhotos.js';

describe('resolveDestinationPhoto', () => {
  it('prefers host-selected coverUrl over destination matching', () => {
    clearDestinationPhotoCache();
    const result = resolveDestinationPhoto({
      destination: 'Nashik, Maharashtra',
      coverUrl: 'https://example.com/custom-cover.jpg',
    });
    assert.equal(result.matchType, 'host');
    assert.equal(result.src, 'https://example.com/custom-cover.jpg');
    assert.equal(result.fallbackSrc, NEUTRAL_TRAVEL_PHOTO.src);
  });

  it('matches exact destinations such as Nashik and Goa', () => {
    clearDestinationPhotoCache();
    const nashik = resolveDestinationPhoto({ destination: 'Nashik, Maharashtra' });
    const goa = resolveDestinationPhoto({ destination: 'Goa, India' });
    assert.equal(nashik.matchType, 'destination');
    assert.equal(nashik.id, 'nashik');
    assert.equal(goa.matchType, 'destination');
    assert.equal(goa.id, 'goa-coast');
  });

  it('matches by coordinates when destination text is generic', () => {
    clearDestinationPhotoCache();
    const result = resolveDestinationPhoto({
      destination: 'Weekend Retreat',
      lat: 19.9975,
      lng: 73.7898,
    });
    assert.equal(result.matchType, 'destination');
    assert.equal(result.id, 'nashik');
  });

  it('falls back to a nearby region photo with actualLocation when destination has no direct photo', () => {
    clearDestinationPhotoCache();
    const result = resolveDestinationPhoto({ destination: 'Igatpuri, Maharashtra' });
    assert.equal(result.matchType, 'nearby');
    assert.equal(result.id, 'western-ghats');
    assert.equal(result.actualLocation, 'Western Ghats, Maharashtra');
  });

  it('falls back to the neutral travel photo when no destination or region matches', () => {
    clearDestinationPhotoCache();
    const result = resolveDestinationPhoto({ destination: 'Unknown Outpost' });
    assert.equal(result.matchType, 'neutral');
    assert.equal(result.src, NEUTRAL_TRAVEL_PHOTO.src);
  });

  it('caches resolved photos for repeated lookups', () => {
    clearDestinationPhotoCache();
    const first = resolveDestinationPhoto({ destination: 'Nashik, Maharashtra' });
    const second = resolveDestinationPhoto({ destination: 'Nashik, Maharashtra' });
    assert.strictEqual(first, second);
  });
});
