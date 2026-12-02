import assert from 'node:assert/strict';
import test from 'node:test';
import { AuthRetryableFetchError } from '@supabase/supabase-js';
import { restoreOfflineUserAfterSessionFailure, restoreOfflineUserFromProfile } from './offlineAuthProfile.js';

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


test('offline refresh failure restores only the last verified active account', () => {
  const context = {
    profile: { supabaseUserId: 'supabase-user-a', backendUserId: 17 },
    activeSupabaseUserId: 'supabase-user-a',
    activeBackendUserId: '17',
    error: new AuthRetryableFetchError('Network unavailable', 0),
    isOnline: false,
  };
  assert.deepEqual(restoreOfflineUserAfterSessionFailure(context), {
    id: '17', __offlineProfile: true,
  });
  for (const unusable of [
    { isOnline: true }, { error: null }, { error: new Error('Session rejected') },
    { activeSupabaseUserId: 'supabase-user-b' }, { activeBackendUserId: '18' },
    { activeSupabaseUserId: null, activeBackendUserId: null, profile: null },
  ]) {
    assert.equal(restoreOfflineUserAfterSessionFailure({ ...context, ...unusable }), null);
  }
});
