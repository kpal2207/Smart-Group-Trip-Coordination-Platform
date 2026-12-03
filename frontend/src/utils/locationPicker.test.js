import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPickedLocation, formatCoordinates, normalizeLongitude, parseCoordinateText, toLatLng } from './locationPicker.js';

test('toLatLng validates ranges, rounds, and rejects (0, 0) and blanks', () => {
  assert.deepEqual(toLatLng('15.4909123456', 73.8278), [15.490912, 73.8278]);
  assert.equal(toLatLng(91, 0), null);
  assert.equal(toLatLng(0, 181), null);
  assert.equal(toLatLng(0, 0), null);
  assert.equal(toLatLng('', 5), null);
  assert.equal(toLatLng(null, 5), null);
  assert.equal(toLatLng('abc', 5), null);
});

test('normalizeLongitude wraps panned-around-the-world values', () => {
  assert.equal(normalizeLongitude(190), -170);
  assert.equal(normalizeLongitude(-190), 170);
  assert.equal(normalizeLongitude(73.8), 73.8);
});

test('parseCoordinateText accepts pasted coordinates only', () => {
  assert.deepEqual(parseCoordinateText('15.49, 73.82'), [15.49, 73.82]);
  assert.deepEqual(parseCoordinateText(' -33.86;151.2 '), [-33.86, 151.2]);
  assert.equal(parseCoordinateText('Panaji, Goa'), null);
  assert.equal(parseCoordinateText('95, 10'), null);
});

test('buildPickedLocation falls back to coordinates for an unnamed pin and trims long text', () => {
  assert.deepEqual(buildPickedLocation({ latitude: 15.5, longitude: 73.8, name: '  ' }),
    { latitude: 15.5, longitude: 73.8, name: '15.50000, 73.80000', address: '' });
  assert.equal(buildPickedLocation({ latitude: 0, longitude: 0, name: 'x' }), null);
  assert.equal(buildPickedLocation({ latitude: 1, longitude: 1, name: 'a'.repeat(250) }).name.length, 200);
  assert.equal(formatCoordinates('x', 1), '');
});
