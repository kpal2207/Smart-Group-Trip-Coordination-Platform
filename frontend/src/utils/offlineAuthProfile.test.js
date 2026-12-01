import assert from 'node:assert/strict';
import test from 'node:test';
import { restoreOfflineUserFromProfile } from './offlineAuthProfile.js';

test('offline identity is restored only for the exact currently authenticated Supabase user', () => {
  const profile = { supabaseUserId: 'supabase-user-a', backendUserId: 17 };
  assert.deepEqual(restoreOfflineUserFromProfile(profile, 'supabase-user-a'), {
    id: '17', __offlineProfile: true,
  });
  assert.equal(restoreOfflineUserFromProfile(profile, 'supabase-user-b'), null);
  assert.equal(restoreOfflineUserFromProfile(profile, null), null);
});

test('incomplete offline identity mappings are rejected', () => {
  assert.equal(restoreOfflineUserFromProfile({ supabaseUserId: 'a' }, 'a'), null);
  assert.equal(restoreOfflineUserFromProfile({ backendUserId: 17 }, 'a'), null);
});
