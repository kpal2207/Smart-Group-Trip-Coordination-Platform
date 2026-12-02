import assert from 'node:assert/strict';
import test from 'node:test';
import { destinationScene } from './destinationScene.js';

test('destinations map to fitting scenes', () => {
  assert.equal(destinationScene('Goa, India').kind, 'coast');
  assert.equal(destinationScene('Manali').kind, 'mountain');
  assert.equal(destinationScene('Jaisalmer, Rajasthan').kind, 'desert');
  assert.equal(destinationScene('Jim Corbett National Park').kind, 'forest');
  assert.equal(destinationScene('Mumbai').kind, 'city');
  assert.equal(destinationScene('Somewhere new').kind, 'road');
});

test('a trip always gets the same artwork', () => {
  assert.deepEqual(destinationScene('Goa', 'Coast run'), destinationScene('Goa', 'Coast run'));
  assert.equal(destinationScene('').kind, 'road');
  assert.equal(destinationScene().palette.length, 6);
});
