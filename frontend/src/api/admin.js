import api from './auth';

export async function getAdminOverview(signal) {
  const response = await api.get('/admin/reports/overview', { signal });
  return response.data;
}

export async function getAdminTrips({ status, limit, offset, signal }) {
  const response = await api.get('/admin/reports/trips', {
    params: { status: status || undefined, limit, offset },
    signal,
  });
  return response.data;
}
