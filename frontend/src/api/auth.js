import axios from 'axios';
import { isBackendApiReadOnly } from '../utils/backendApiAccess';
import { resolveApiBaseUrl } from '../utils/apiUrl';

const API_URL = resolveApiBaseUrl(import.meta.env);

const api = axios.create({
  baseURL: API_URL,
  headers: { 'Content-Type': 'application/json' },
  timeout: 3000,
});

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
