export function restoreOfflineUserFromProfile(profile, supabaseUserId) {
  if (supabaseUserId == null || String(supabaseUserId).trim() === '') return null;
  if (!profile || profile.supabaseUserId !== String(supabaseUserId)) return null;
  if (profile.backendUserId == null || String(profile.backendUserId).trim() === '') return null;
  return { id: String(profile.backendUserId), __offlineProfile: true };
}
