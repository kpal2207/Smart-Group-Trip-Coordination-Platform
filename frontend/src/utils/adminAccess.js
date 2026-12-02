export function canViewAdminReports(user) {
  return user?.is_admin === true && !user.__offlineProfile;
}
