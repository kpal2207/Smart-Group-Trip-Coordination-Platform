import assert from 'node:assert/strict';
import test from 'node:test';
import { getSosChannelTopic, buildSosChannelConfig } from './sosSender.js';
import {
  buildConvoyChannelConfig,
  buildTripLifecycleChannelConfig,
  getConvoyChannelTopic,
  getTripLifecycleChannelTopic,
} from './realtimeChannels.js';

test('live GPS uses a private, receive-only channel scoped to the trip epoch', () => {
  assert.equal(getConvoyChannelTopic(42, 3), 'convoy:42:3');
  assert.equal(getConvoyChannelTopic(42), 'convoy:42:1');
  assert.deepEqual(buildConvoyChannelConfig(), { config: { private: true } });
});

test('the lifecycle channel is private', () => {
  assert.equal(getTripLifecycleChannelTopic('42'), 'trip-lifecycle:42');
  assert.deepEqual(buildTripLifecycleChannelConfig(), { config: { private: true } });
});

test('topics match the exact formats the database policies authorize', () => {
  assert.match(getConvoyChannelTopic(7, 2), /^convoy:[1-9][0-9]*:[1-9][0-9]*$/);
  assert.match(getTripLifecycleChannelTopic(7), /^trip-lifecycle:[1-9][0-9]*$/);
  assert.match(getSosChannelTopic(7), /^sos-alerts:[1-9][0-9]*$/);
  assert.equal(buildSosChannelConfig().config.private, true);
});

test('no simulation channel exists: the dev simulation never uses Realtime', async () => {
  const channels = await import('./realtimeChannels.js');
  assert.equal(Object.keys(channels).some((name) => /simulation/i.test(name)), false);
});
