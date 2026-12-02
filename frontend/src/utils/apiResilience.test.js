import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';
import {
  MAX_READ_RETRIES,
  READ_TIMEOUT_MS,
  WRITE_TIMEOUT_MS,
  createSlowRequestTracker,
  getRetryDelayMs,
  installApiResilience,
  resolveRequestTimeout,
  shouldRetryRequest,
  waitForRetry,
  warmUpBackend,
} from './apiResilience.js';

const timeoutError = (config) => Object.assign(new Error('timeout'), { config, code: 'ECONNABORTED' });
const statusError = (config, status) => Object.assign(new Error(`HTTP ${status}`), { config, response: { status } });

describe('resolveRequestTimeout', () => {
  test('reads get the read timeout and writes the longer write timeout', () => {
    assert.equal(resolveRequestTimeout({ method: 'get' }), READ_TIMEOUT_MS);
    assert.equal(resolveRequestTimeout({}), READ_TIMEOUT_MS);
    for (const method of ['post', 'put', 'patch', 'delete', 'POST']) {
      assert.equal(resolveRequestTimeout({ method }), WRITE_TIMEOUT_MS);
    }
  });

  test('timeouts cover a ~60 s cold start instead of the old 3 s', () => {
    assert.ok(READ_TIMEOUT_MS >= 30_000);
    assert.ok(WRITE_TIMEOUT_MS >= 60_000);
  });

  test('an explicit per-request timeout is preserved', () => {
    assert.equal(resolveRequestTimeout({ method: 'post', timeout: 12_000 }), 12_000);
    assert.equal(resolveRequestTimeout({ method: 'get', timeout: 0 }), READ_TIMEOUT_MS);
  });
});

describe('shouldRetryRequest', () => {
  const get = { method: 'get' };

  test('retries reads on timeouts, network errors and gateway errors', () => {
    assert.equal(shouldRetryRequest(timeoutError(get), { attempt: 0 }), true);
    assert.equal(shouldRetryRequest({ config: get, code: 'ERR_NETWORK' }, { attempt: 0 }), true);
    for (const status of [502, 503, 504]) {
      assert.equal(shouldRetryRequest(statusError(get, status), { attempt: 0 }), true);
    }
  });

  test('never retries writes, so SOS or expenses cannot be submitted twice', () => {
    for (const method of ['post', 'put', 'patch', 'delete']) {
      assert.equal(shouldRetryRequest(timeoutError({ method }), { attempt: 0 }), false);
      assert.equal(shouldRetryRequest(statusError({ method }, 503), { attempt: 0 }), false);
    }
  });

  test('does not retry client or auth errors', () => {
    for (const status of [400, 401, 403, 404, 409, 422, 500]) {
      assert.equal(shouldRetryRequest(statusError(get, status), { attempt: 0 }), false);
    }
  });

  test('stops after the retry budget, when offline, or when cancelled', () => {
    assert.equal(shouldRetryRequest(timeoutError(get), { attempt: MAX_READ_RETRIES }), false);
    assert.equal(shouldRetryRequest(timeoutError(get), { attempt: 0, isOnline: false }), false);
    assert.equal(shouldRetryRequest({ config: get, code: 'ERR_CANCELED' }, { attempt: 0 }), false);
    const controller = new AbortController();
    controller.abort();
    assert.equal(shouldRetryRequest(timeoutError({ ...get, signal: controller.signal }), { attempt: 0 }), false);
    assert.equal(shouldRetryRequest({ code: 'ECONNABORTED' }, { attempt: 0 }), false);
  });

  test('retry delays back off', () => {
    assert.ok(getRetryDelayMs(1) > getRetryDelayMs(0));
    assert.equal(getRetryDelayMs(99), getRetryDelayMs(1));
  });
});

describe('waitForRetry', () => {
  test('resolves after the delay', async () => {
    await waitForRetry(1);
  });

  test('rejects immediately when aborted', async () => {
    const controller = new AbortController();
    const pending = waitForRetry(60_000, controller.signal);
    controller.abort();
    await assert.rejects(pending);
    const already = new AbortController();
    already.abort();
    await assert.rejects(waitForRetry(1, already.signal));
  });
});

describe('createSlowRequestTracker', () => {
  function fakeTimers() {
    const timers = new Map();
    let next = 0;
    return {
      schedule: (fn) => { const id = ++next; timers.set(id, fn); return id; },
      cancel: (id) => timers.delete(id),
      fireAll: () => { const fns = [...timers.values()]; timers.clear(); fns.forEach((fn) => fn()); },
      size: () => timers.size,
    };
  }

  test('reports slow only after the threshold and clears when requests end', () => {
    const t = fakeTimers();
    const tracker = createSlowRequestTracker({ schedule: t.schedule, cancel: t.cancel });
    const events = [];
    tracker.subscribe((slow) => events.push(slow));

    const endA = tracker.begin();
    const endB = tracker.begin();
    assert.equal(tracker.isSlow(), false);
    t.fireAll();
    assert.equal(tracker.isSlow(), true);
    endA();
    assert.equal(tracker.isSlow(), true);
    endB();
    endB(); // idempotent
    assert.equal(tracker.isSlow(), false);
    assert.deepEqual(events, [true, false]);
  });

  test('fast requests never trigger the notice and leave no timers', () => {
    const t = fakeTimers();
    const tracker = createSlowRequestTracker({ schedule: t.schedule, cancel: t.cancel });
    const events = [];
    tracker.subscribe((slow) => events.push(slow));
    tracker.begin()();
    assert.equal(t.size(), 0);
    assert.deepEqual(events, []);
  });
});

describe('warmUpBackend', () => {
  test('pings /health on the API base URL without credentials', async () => {
    const calls = [];
    const ok = await warmUpBackend({
      baseUrl: 'https://api.example.com/',
      fetchImpl: async (url, init) => { calls.push({ url, init }); return { ok: true }; },
    });
    assert.equal(ok, true);
    assert.equal(calls[0].url, 'https://api.example.com/health');
    assert.equal(calls[0].init.credentials, 'omit');
  });

  test('never throws', async () => {
    assert.equal(await warmUpBackend({ baseUrl: '', fetchImpl: async () => { throw new Error('down'); } }), false);
    assert.equal(await warmUpBackend({ baseUrl: '', fetchImpl: null }), false);
  });
});

describe('installApiResilience with a real Axios instance', () => {
  function makeClient(responses, { isOnline = true } = {}) {
    const seen = [];
    const instance = axios.create({
      timeout: 0,
      adapter: async (config) => {
        seen.push({ method: config.method, timeout: config.timeout });
        const next = responses.shift();
        if (next === 'timeout') throw timeoutError(config);
        if (typeof next === 'number' && next >= 400) {
          const err = statusError(config, next);
          err.response = { status: next, config, data: {}, headers: {} };
          throw err;
        }
        return { data: { ok: true }, status: 200, statusText: 'OK', headers: {}, config };
      },
    });
    const tracker = createSlowRequestTracker({ schedule: () => 0, cancel: () => {} });
    installApiResilience(instance, { tracker, getIsOnline: () => isOnline, wait: async () => {} });
    return { instance, seen, tracker };
  }

  test('a read that times out while the server wakes is retried and succeeds', async () => {
    const { instance, seen } = makeClient(['timeout', 503, 200]);
    const res = await instance.get('/auth/me');
    assert.equal(res.status, 200);
    assert.equal(seen.length, 3);
    assert.ok(seen.every((call) => call.timeout === READ_TIMEOUT_MS));
  });

  test('a read gives up after the retry budget', async () => {
    const { instance, seen } = makeClient(['timeout', 'timeout', 'timeout', 200]);
    await assert.rejects(instance.get('/trips/'));
    assert.equal(seen.length, 1 + MAX_READ_RETRIES);
  });

  test('a normal write is sent exactly once with the long timeout', async () => {
    const { instance, seen } = makeClient(['timeout', 200]);
    await assert.rejects(instance.post('/trips/1/expenses', {}));
    assert.deepEqual(seen, [{ method: 'post', timeout: WRITE_TIMEOUT_MS }]);
  });

  test('urgent SOS requests keep their short timeout without cold-start retries', async () => {
    const { instance, seen } = makeClient(['timeout', 'timeout', 200]);
    await assert.rejects(instance.post('/trips/1/sos', {}, { timeout: 3000 }));
    await assert.rejects(instance.get('/trips/1/sos/active', { timeout: 3000, retryOnWake: false }));
    assert.deepEqual(seen, [{ method: 'post', timeout: 3000 }, { method: 'get', timeout: 3000 }]);
  });

  test('a 401 is returned immediately', async () => {
    const { instance, seen } = makeClient([401, 200]);
    await assert.rejects(instance.get('/auth/me'), (err) => err.response.status === 401);
    assert.equal(seen.length, 1);
  });

  test('offline reads fail fast so offline mode can take over', async () => {
    const { instance, seen } = makeClient(['timeout', 200], { isOnline: false });
    await assert.rejects(instance.get('/auth/me'));
    assert.equal(seen.length, 1);
  });

  test('slow tracking ends on success and failure', async () => {
    const { instance, tracker } = makeClient([200, 'timeout', 'timeout', 'timeout']);
    await instance.get('/a');
    await assert.rejects(instance.get('/b'));
    assert.equal(tracker.isSlow(), false);
  });

  test('a request blocked by a later-registered interceptor is never tracked', async () => {
    let begun = 0;
    const instance = axios.create({ adapter: async () => { throw new Error('should not send'); } });
    installApiResilience(instance, { tracker: { begin: () => { begun += 1; return () => {}; } } });
    instance.interceptors.request.use(() => Promise.reject(new axios.CanceledError('offline read-only')));
    await assert.rejects(instance.get('/trips/'));
    assert.equal(begun, 0);
  });
});
