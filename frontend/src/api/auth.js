import axios from 'axios';
import { isBackendApiReadOnly } from '../utils/backendApiAccess';
import { resolveApiBaseUrl } from '../utils/apiUrl';
import { createSlowRequestTracker, installApiResilience } from '../utils/apiResilience';

export const API_URL = resolveApiBaseUrl(import.meta.env);

// Lets the UI explain long waits while a sleeping backend wakes up.
export const slowRequestTracker = createSlowRequestTracker();

const api = axios.create({
  baseURL: API_URL,
  headers: { 'Content-Type': 'application/json' },
  // 0 = choose per request: 30 s for reads (retried), 60 s for writes (never
  // retried). See utils/apiResilience.js. Explicit per-call timeouts still win.
  timeout: 0,
});

// Registered before the auth interceptor: Axios runs request interceptors in
// reverse order, so requests blocked by offline mode are never tracked as slow.
installApiResilience(api, { tracker: slowRequestTracker });

// Automatically attach JWT token to requests
api.interceptors.request.use((config) => {
  // Allow only the explicit session check while ordinary offline requests stay blocked.
  const isSessionCheck = config.method === 'get' && config.url === '/auth/me' && config.headers.has('Authorization');
  if (!isSessionCheck && isBackendApiReadOnly(typeof localStorage !== 'undefined' ? localStorage : null)) {
    return Promise.reject(new axios.CanceledError('Offline session is read-only; backend requests are disabled.'));
  }
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('access_token') : null;
  if (token && !config.headers.has('Authorization')) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

export const getMe = ({ signal, validationToken } = {}) =>
  api.get('/auth/me', {
    signal,
    headers: validationToken ? { Authorization: `Bearer ${validationToken}` } : undefined,
  });

export default api;
