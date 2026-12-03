import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SHARING_STATUS,
  buildTelemetryPing,
  classifySubmitError,
  createLocationSharingSession,
  isFixStale,
} from './locationSharingSession.js';

function fakeGeolocation(now) {
  const watches = new Map();
  let nextId = 1;
  return {
    watches,
    watchPosition(onFix, onError) {
      const id = nextId++;
      watches.set(id, { onFix, onError });
      return id;
    },
    clearWatch(id) {
      watches.delete(id);
    },
    fix(latitude = 15.5, longitude = 73.8, speed = 10, timestamp = now()) {
      for (const { onFix } of watches.values()) onFix({ timestamp, coords: { latitude, longitude, speed, heading: 90, accuracy: 8 } });
    },
    fail(code) {
      for (const { onError } of watches.values()) onError({ code });
    },
  };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

function setup({ submit } = {}) {
  let clock = 1_000_000;
  const geolocation = fakeGeolocation(() => clock);
  const pings = [];
  const session = createLocationSharingSession({
    geolocation,
    now: () => clock,
    submitPing: submit ?? (async (tripId, ping) => { pings.push({ tripId, ping }); }),
  });
  return { geolocation, pings, session, tick: (ms) => { clock += ms; } };
}

test('starting twice for the same trip keeps exactly one watcher', () => {
  const { geolocation, session } = setup();
  assert.equal(session.start(7), true);
  assert.equal(session.start(7), false);
  assert.equal(session.start('7'), false);
  assert.equal(geolocation.watches.size, 1);
  assert.equal(session.getState().status, SHARING_STATUS.STARTING);
});

test('a fix makes the session live and posts a ping to the server', async () => {
  const { geolocation, session, pings } = setup();
  session.start(7);
  geolocation.fix();
  await flush();
  assert.equal(session.getState().status, SHARING_STATUS.LIVE);
  assert.equal(pings.length, 1);
  assert.equal(pings[0].tripId, 7);
  assert.equal(pings[0].ping.is_ghost_mode, false);
  assert.ok(session.getState().lastSyncedAt);
});

test('stop clears the watcher and later fixes are ignored', async () => {
  const { geolocation, session, pings } = setup();
  session.start(7);
  const [listener] = geolocation.watches.values();
  session.stop();
  assert.equal(geolocation.watches.size, 0);
  assert.equal(session.hasActiveWatch(), false);
  listener.onFix({ coords: { latitude: 1, longitude: 2, speed: 0 } });
  await flush();
  assert.equal(pings.length, 0);
  assert.equal(session.getState().status, SHARING_STATUS.OFF);
});

test('switching to another trip replaces the watcher instead of adding one', () => {
  const { geolocation, session } = setup();
  session.start(7);
  session.start(8);
  assert.equal(geolocation.watches.size, 1);
  assert.equal(session.getState().tripId, 8);
});

test('Ghost Mode can be set while sharing is off and survives start/stop', async () => {
  const { geolocation, session, pings } = setup();
  session.setGhostMode(true);
  assert.equal(session.getState().ghostMode, true);
  assert.equal(geolocation.watches.size, 0, 'Ghost Mode never starts sharing');
  assert.equal(pings.length, 0, 'Ghost Mode with GPS off sends nothing');

  session.start(7);
  geolocation.fix();
  await flush();
  assert.equal(pings.at(-1).ping.is_ghost_mode, true);
  session.stop();
  assert.equal(session.getState().ghostMode, true);
  session.start(7);
  assert.equal(session.getState().ghostMode, true);
});

test('turning Ghost Mode on while live immediately sends a masked ping', async () => {
  const { geolocation, session, pings } = setup();
  session.start(7);
  geolocation.fix();
  await flush();
  session.setGhostMode(true);
  await flush();
  assert.equal(pings.length, 2);
  assert.equal(pings[1].ping.is_ghost_mode, true);
});

test('freshness uses the device timestamp and privacy updates have their own send order', async () => {
  const { geolocation, session, pings, tick } = setup();
  session.start(7);
  geolocation.fix(15.5, 73.8, 10, 900_000);
  assert.equal(session.getState().lastFix, null);

  geolocation.fix(15.5, 73.8, 10, 995_000);
  assert.equal(session.getState().lastFix.capturedAt, 995_000);
  tick(61_000);
  session.setGhostMode(true);
  await flush();
  assert.equal(pings.length, 2);
  assert.equal(pings[0].ping.recorded_at, new Date(995_000).toISOString());
  assert.equal(pings[1].ping.recorded_at, pings[0].ping.recorded_at);
  assert.equal(pings[1].ping.is_ghost_mode, true);
  assert.ok(pings[1].ping.client_sent_at > pings[0].ping.client_sent_at);

  session.setGhostMode(false);
  await flush();
  assert.equal(pings.length, 2, 'unmasking waits for a fresh position');
});

test('permission denied stops sharing for good', () => {
  const { geolocation, session } = setup();
  session.start(7);
  geolocation.fail(1);
  assert.equal(session.getState().status, SHARING_STATUS.DENIED);
  assert.equal(geolocation.watches.size, 0);
});

test('timeouts keep the watcher running and recover on the next fix', async () => {
  const { geolocation, session } = setup();
  session.start(7);
  geolocation.fail(3);
  assert.equal(session.getState().status, SHARING_STATUS.WEAK);
  assert.equal(session.getState().positionError, 'timeout');
  assert.equal(geolocation.watches.size, 1);
  geolocation.fix();
  await flush();
  assert.equal(session.getState().status, SHARING_STATUS.LIVE);
});

test('the server ending the trip stops sharing', async () => {
  const { geolocation, session } = setup({
    submit: async () => { throw { response: { status: 409, data: { detail: 'This trip has ended.' } } }; },
  });
  session.start(7);
  geolocation.fix();
  await flush();
  assert.equal(session.getState().status, SHARING_STATUS.ENDED);
  assert.equal(geolocation.watches.size, 0);
});

test('losing membership stops sharing; network errors only flag a sync problem', async () => {
  let failure = { message: 'Network Error' };
  const { geolocation, session } = setup({ submit: async () => { throw failure; } });
  session.start(7);
  geolocation.fix();
  await flush();
  assert.equal(session.getState().status, SHARING_STATUS.LIVE);
  assert.equal(session.getState().syncError, true);

  failure = { response: { status: 403 } };
  session.resume();
  geolocation.fix();
  await flush();
  assert.equal(session.getState().status, SHARING_STATUS.REVOKED);
  assert.equal(geolocation.watches.size, 0);
});

test('missing geolocation support is reported without a watcher', () => {
  const session = createLocationSharingSession({ geolocation: undefined, submitPing: async () => {} });
  session.start(7);
  assert.equal(session.getState().status, SHARING_STATUS.UNSUPPORTED);
});

test('helpers', () => {
  assert.equal(buildTelemetryPing({ coords: { latitude: NaN, longitude: 1 } }, false), null);
  const ping = buildTelemetryPing({ coords: { latitude: 1.23456789, longitude: 2, speed: 10, heading: null } }, true, 0);
  assert.deepEqual(ping, { latitude: 1.234568, longitude: 2, speed_kmh: 36, heading: null, is_ghost_mode: true, recorded_at: new Date(0).toISOString() });
  assert.equal(classifySubmitError({ response: { status: 400, data: { detail: 'Trip has ended.' } } }), SHARING_STATUS.ENDED);
  assert.equal(classifySubmitError({ response: { status: 404 } }), SHARING_STATUS.REVOKED);
  assert.equal(classifySubmitError({ response: { status: 500 } }), null);
  assert.equal(isFixStale({ capturedAt: 0 }, 61_000), true);
  assert.equal(isFixStale({ capturedAt: 0 }, 30_000), false);
});
