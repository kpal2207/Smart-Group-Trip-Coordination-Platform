import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildBroadcastTelemetryPayload } from './geolocation.js';
import { createGpsSubmissionThrottle, createGpsTelemetryPublisher } from './gpsTelemetry.js';

function startPing(publisher, pingData, output, canBroadcast = () => true) {
  let accept;
  let reject;
  const pending = new Promise((resolve, rejectRequest) => {
    accept = resolve;
    reject = rejectRequest;
  });
  const done = publisher.publish({
    persist: () => pending,
    canBroadcast,
    broadcast: () => output.push(buildBroadcastTelemetryPayload({ id: 1 }, pingData)),
    onPersistenceError: (error) => output.push(error),
  });
  return { accept, reject, done };
}

const visiblePing = { latitude: 15, longitude: 74, is_ghost_mode: false };

test('a delayed visible ping cannot restore a Ghost Mode marker', async () => {
  const publisher = createGpsTelemetryPublisher();
  const sent = [];
  const visible = startPing(publisher, visiblePing, sent);

  publisher.invalidate();
  const hidden = startPing(publisher, { ...visiblePing, is_ghost_mode: true }, sent);
  hidden.accept();
  await hidden.done;
  visible.accept();
  await visible.done;

  assert.deepEqual(sent.map(({ latitude, longitude, is_ghost_mode }) =>
    [latitude, longitude, is_ghost_mode]), [[null, null, true]]);
});

test('stopping GPS suppresses pending requests even after sharing restarts', async () => {
  const publisher = createGpsTelemetryPublisher();
  const sent = [];
  const oldWatch = startPing(publisher, visiblePing, sent);

  publisher.invalidate();
  const newWatch = startPing(publisher, { ...visiblePing, latitude: 16 }, sent);
  oldWatch.accept();
  await oldWatch.done;
  assert.equal(sent.length, 0);

  newWatch.accept();
  await newWatch.done;
  assert.deepEqual(sent.map(({ latitude }) => latitude), [16]);
});

test('a completed older ping cannot replace a newer location', async () => {
  const publisher = createGpsTelemetryPublisher();
  const sent = [];
  const older = startPing(publisher, visiblePing, sent);
  const newer = startPing(publisher, { ...visiblePing, latitude: 16 }, sent);

  newer.accept();
  await newer.done;
  older.accept();
  await older.done;

  assert.deepEqual(sent.map(({ latitude }) => latitude), [16]);
});

test('a rejected ping triggers error handling without broadcasting coordinates', async () => {
  const publisher = createGpsTelemetryPublisher();
  const sent = [];
  const ping = startPing(publisher, visiblePing, sent);
  const error = new Error('Trip ended');
  ping.reject(error);
  await ping.done;
  assert.deepEqual(sent, [error]);
});

test('a ping accepted after its realtime channel changes is discarded', async () => {
  const publisher = createGpsTelemetryPublisher();
  const sent = [];
  let sameChannel = true;
  const ping = startPing(publisher, visiblePing, sent, () => sameChannel);
  sameChannel = false;
  ping.accept();
  await ping.done;
  assert.deepEqual(sent, []);
});

for (const [speed, interval] of [[75, 5000], [25, 15000], [0, 30000], [null, 15000]]) {
  test(`GPS speed ${speed} submits at ${interval} ms intervals`, () => {
    const throttle = createGpsSubmissionThrottle();
    assert.equal(throttle.shouldSubmit(speed, { now: 0 }), true);
    assert.equal(throttle.shouldSubmit(speed, { now: interval - 1 }), false);
    assert.equal(throttle.shouldSubmit(speed, { now: interval }), true);
  });
}

test('privacy updates bypass GPS throttling and stopping resets the first fix', () => {
  const throttle = createGpsSubmissionThrottle();
  assert.equal(throttle.shouldSubmit(0, { now: 0 }), true);
  assert.equal(throttle.shouldSubmit(0, { now: 1, immediate: true }), true);
  assert.equal(throttle.shouldSubmit(0, { now: 30000 }), false);
  throttle.reset();
  assert.equal(throttle.shouldSubmit(0, { now: 30001 }), true);
});
