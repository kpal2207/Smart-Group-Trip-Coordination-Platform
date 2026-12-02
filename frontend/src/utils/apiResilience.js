/**
 * Resilience helpers for the Axios API client.
 *
 * The production backend runs on a host that sleeps when idle; the first
 * request after a sleep can take ~40-60 s. Short timeouts turned that delay
 * into failed sign-ins (a failed /auth/me logs the user out or drops them
 * into offline read-only mode). These helpers:
 *   - give reads and writes realistic per-attempt timeouts,
 *   - retry only idempotent reads on wake-up style failures (never writes,
 *     so an SOS or expense can't be submitted twice),
 *   - track slow requests so the UI can explain the delay,
 *   - ping /health early so the backend starts waking before sign-in.
 */

export const READ_TIMEOUT_MS = 30_000;
export const WRITE_TIMEOUT_MS = 60_000;
export const MAX_READ_RETRIES = 2;
export const RETRY_DELAYS_MS = [1_500, 4_000];
export const SLOW_REQUEST_AFTER_MS = 4_000;

const IDEMPOTENT_METHODS = new Set(['get', 'head', 'options']);
const RETRYABLE_STATUSES = new Set([502, 503, 504]);
const RETRYABLE_NETWORK_CODES = new Set(['ECONNABORTED', 'ETIMEDOUT', 'ERR_NETWORK']);

function methodOf(config) {
  return String(config?.method || 'get').toLowerCase();
}

/** Keep an explicit per-request timeout; otherwise choose one by method. */
export function resolveRequestTimeout(config) {
  const explicit = Number(config?.timeout);
  if (Number.isFinite(explicit) && explicit > 0) return explicit;
  return IDEMPOTENT_METHODS.has(methodOf(config)) ? READ_TIMEOUT_MS : WRITE_TIMEOUT_MS;
}

/**
 * Decide whether a failed request should be retried.
 * @param {object} error Axios error (has .config, maybe .response, .code)
 * @param {{ attempt: number, isOnline?: boolean }} options attempt = retries already made
 */
export function shouldRetryRequest(error, { attempt, isOnline } = {}) {
  const config = error?.config;
  if (!config || config.retryOnWake === false) return false;
  if (error?.code === 'ERR_CANCELED' || error?.name === 'CanceledError') return false;
  if (config.signal?.aborted) return false;
  if (!IDEMPOTENT_METHODS.has(methodOf(config))) return false;
  if (!(attempt < MAX_READ_RETRIES)) return false;
  // The browser knows it is offline: fail fast so offline mode can take over.
  if (isOnline === false) return false;

  const status = error?.response?.status;
  if (status != null) return RETRYABLE_STATUSES.has(status);
  return RETRYABLE_NETWORK_CODES.has(error?.code);
}

export function getRetryDelayMs(attempt) {
  return RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)];
}

/** Resolve after `ms`, or reject immediately if `signal` aborts. */
export function waitForRetry(ms, signal, { schedule = setTimeout, cancel = clearTimeout } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error('aborted'));
      return;
    }
    const onAbort = () => {
      cancel(timer);
      reject(signal.reason ?? new Error('aborted'));
    };
    const timer = schedule(() => {
      signal?.removeEventListener?.('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener?.('abort', onAbort, { once: true });
  });
}

/**
 * Tracks in-flight requests and reports when any has been pending longer
 * than `slowAfterMs`. `begin()` returns an idempotent `end()` function.
 */
export function createSlowRequestTracker({
  slowAfterMs = SLOW_REQUEST_AFTER_MS,
  schedule = setTimeout,
  cancel = clearTimeout,
} = {}) {
  const slowIds = new Set();
  const timers = new Map();
  const listeners = new Set();
  let nextId = 0;
  let lastSlow = false;

  const notify = () => {
    const slow = slowIds.size > 0;
    if (slow === lastSlow) return;
    lastSlow = slow;
    listeners.forEach((listener) => listener(slow));
  };

  return {
    begin() {
      const id = ++nextId;
      timers.set(id, schedule(() => {
        timers.delete(id);
        slowIds.add(id);
        notify();
      }, slowAfterMs));
      let ended = false;
      return () => {
        if (ended) return;
        ended = true;
        if (timers.has(id)) {
          cancel(timers.get(id));
          timers.delete(id);
        }
        if (slowIds.delete(id)) notify();
      };
    },
    isSlow: () => slowIds.size > 0,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/**
 * Fire-and-forget request that starts waking a sleeping backend. Never throws.
 * Resolves true when the backend answered with a 2xx status.
 */
export async function warmUpBackend({ baseUrl, fetchImpl = globalThis.fetch, timeoutMs = WRITE_TIMEOUT_MS } = {}) {
  if (typeof fetchImpl !== 'function') return false;
  const base = String(baseUrl ?? '').replace(/\/+$/, '');
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const response = await fetchImpl(`${base}/health`, {
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      signal: controller?.signal,
    });
    return Boolean(response?.ok);
  } catch {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Attach timeout, retry and slow-request tracking to an Axios instance.
 * `getIsOnline` defaults to navigator.onLine when available.
 */
export function installApiResilience(instance, {
  tracker,
  getIsOnline = () => (typeof navigator === 'undefined' ? undefined : navigator.onLine),
  wait = waitForRetry,
} = {}) {
  instance.interceptors.request.use((config) => {
    config.timeout = resolveRequestTimeout(config);
    if (tracker && !config.__endSlowTracking) {
      config.__endSlowTracking = tracker.begin();
    }
    return config;
  });

  const finish = (config) => {
    config?.__endSlowTracking?.();
  };

  instance.interceptors.response.use(
    (response) => {
      finish(response.config);
      return response;
    },
    async (error) => {
      const config = error?.config;
      const attempt = config?.__retryCount ?? 0;
      if (!shouldRetryRequest(error, { attempt, isOnline: getIsOnline() })) {
        finish(config);
        throw error;
      }
      config.__retryCount = attempt + 1;
      try {
        await wait(getRetryDelayMs(attempt), config.signal);
      } catch {
        finish(config);
        throw error;
      }
      try {
        return await instance.request(config);
      } finally {
        // The retried request may be rejected before it is sent (e.g. offline
        // read-only mode), in which case its error carries no config.
        finish(config);
      }
    }
  );
  return instance;
}
