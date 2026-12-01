import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveApiBaseUrl } from './apiUrl.js';

test('blank VITE_API_URL resolves to empty string for same-origin requests', () => {
  assert.equal(resolveApiBaseUrl({ VITE_API_URL: '', DEV: false, MODE: 'production' }), '');
  assert.equal(resolveApiBaseUrl({ VITE_API_URL: '   ', DEV: true, MODE: 'development' }), '');
});

test('configured VITE_API_URL is preserved and trimmed', () => {
  assert.equal(
    resolveApiBaseUrl({ VITE_API_URL: 'http://localhost:8000', DEV: true }),
    'http://localhost:8000'
  );
  assert.equal(
    resolveApiBaseUrl({ VITE_API_URL: ' https://api.example.com ', MODE: 'production' }),
    'https://api.example.com'
  );
});

test('unset VITE_API_URL falls back to localhost only in development', () => {
  assert.equal(resolveApiBaseUrl({ DEV: true, MODE: 'development' }), 'http://localhost:8000');
  assert.equal(resolveApiBaseUrl({ DEV: false, MODE: 'production' }), '');
  assert.equal(resolveApiBaseUrl({}), '');
});
