import assert from 'node:assert/strict';
import test from 'node:test';
import { getSosChannelTopic, buildSosChannelConfig } from './sosSender.js';
import {
  buildConvoyChannelConfig,
  buildConvoySimulationChannelConfig,
  buildTripLifecycleChannelConfig,
  getConvoyChannelTopic,
  getConvoySimulationChannelTopic,
  getTripLifecycleChannelTopic,
} from './realtimeChannels.js';

test('live GPS uses a private, receive-only channel scoped to the trip epoch', () => {
  assert.equal(getConvoyChannelTopic(42, 3), 'convoy:42:3');
  assert.equal(getConvoyChannelTopic(42), 'convoy:42:1');
  assert.deepEqual(buildConvoyChannelConfig(), { config: { private: true } });
});

test('simulation and lifecycle channels are private', () => {
  assert.equal(getConvoySimulationChannelTopic(42), 'convoy-sim:42');
  assert.deepEqual(buildConvoySimulationChannelConfig(), { config: { private: true, broadcast: { self: false } } });
  assert.equal(getTripLifecycleChannelTopic('42'), 'trip-lifecycle:42');
  assert.deepEqual(buildTripLifecycleChannelConfig(), { config: { private: true } });
});

test('topics match the exact formats the database policies authorize', () => {
  assert.match(getConvoyChannelTopic(7, 2), /^convoy:[1-9][0-9]*:[1-9][0-9]*$/);
  assert.match(getConvoySimulationChannelTopic(7), /^convoy-sim:[1-9][0-9]*$/);
  assert.match(getTripLifecycleChannelTopic(7), /^trip-lifecycle:[1-9][0-9]*$/);
  assert.match(getSosChannelTopic(7), /^sos-alerts:[1-9][0-9]*$/);
  assert.equal(buildSosChannelConfig().config.private, true);
});
