import axios from 'axios';
import { resolveApiBaseUrl } from '../utils/apiUrl';

const API_URL = resolveApiBaseUrl(import.meta.env);

const api = axios.create({
  baseURL: API_URL,
  headers: { 'Content-Type': 'application/json' },
  timeout: 3000,
});

// Automatically attach JWT token to requests
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('access_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

export const getMe = () => api.get('/auth/me');

export default api;
