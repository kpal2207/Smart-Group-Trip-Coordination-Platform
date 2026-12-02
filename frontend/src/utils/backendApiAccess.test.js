import assert from 'node:assert/strict';
import test from 'node:test';
import { isBackendApiReadOnly, OFFLINE_READ_ONLY_KEY } from './backendApiAccess.js';

test('offline identity blocks all backend API calls', () => {
  const storage = { getItem: key => key === OFFLINE_READ_ONLY_KEY ? 'true' : null };
  assert.equal(isBackendApiReadOnly(storage), true);
});

test('backend API is allowed only after online authentication clears the read-only flag', () => {
  const storage = { getItem: () => null };
  assert.equal(isBackendApiReadOnly(storage), false);
  assert.equal(isBackendApiReadOnly(null), false);
});
