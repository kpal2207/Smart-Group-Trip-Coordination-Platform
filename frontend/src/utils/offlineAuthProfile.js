import { isAuthRetryableFetchError } from '@supabase/supabase-js';

export function restoreOfflineUserFromProfile(profile, supabaseUserId) {
  if (supabaseUserId == null || String(supabaseUserId).trim() === '') return null;
  if (!profile || profile.supabaseUserId !== String(supabaseUserId)) return null;
  if (profile.backendUserId == null || String(profile.backendUserId).trim() === '') return null;
  return { id: String(profile.backendUserId), __offlineProfile: true };
}


export function restoreOfflineUserAfterSessionFailure({
  profile, activeSupabaseUserId, activeBackendUserId, error, isOnline,
}) {
  if (isOnline || !isAuthRetryableFetchError(error)) return null;
  const user = restoreOfflineUserFromProfile(profile, activeSupabaseUserId);
  return user && user.id === activeBackendUserId ? user : null;
}
