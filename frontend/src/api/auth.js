import axios from 'axios';
import { isBackendApiReadOnly } from '../utils/backendApiAccess';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8000';

const api = axios.create({
  baseURL: API_URL,
  headers: { 'Content-Type': 'application/json' },
  timeout: 3000,
});

// Automatically attach JWT token to requests
api.interceptors.request.use((config) => {
  if (isBackendApiReadOnly(typeof localStorage !== 'undefined' ? localStorage : null)) {
    return Promise.reject(new axios.CanceledError('Offline session is read-only; backend requests are disabled.'));
  }
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('access_token') : null;
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

export const getMe = (config = {}) => api.get('/auth/me', config);

export default api;
