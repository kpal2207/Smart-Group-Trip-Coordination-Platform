import { useContext, useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getMyTrips } from '../api/trip';
import { AuthContext } from '../context/AuthContext';
import { offlineTripCache } from '../utils/offlineTripCache';
import {
  ACTIVE_USER_STORAGE_KEY, OfflineSnapshotUnavailableError, loadMyTripsSnapshot, offlineSnapshotQueryOptions,
} from '../utils/offlineTripQueries';

/** The signed-in user's trips, with the saved offline copy when the network is gone. */
export function useMyTrips() {
  const { user } = useContext(AuthContext);
  const queryClient = useQueryClient();
  const [isOnline, setIsOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      if (user?.id != null) queryClient.invalidateQueries({ queryKey: ['myTrips', user.id] });
    };
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [queryClient, user?.id]);

  const query = useQuery({
    ...offlineSnapshotQueryOptions,
    queryKey: ['myTrips', user?.id],
    enabled: Boolean(user?.id),
    queryFn: ({ signal }) => loadMyTripsSnapshot({
      user,
      fetchTrips: getMyTrips,
      cache: offlineTripCache,
      getActiveUserId: () => localStorage.getItem(ACTIVE_USER_STORAGE_KEY),
      signal,
      isOnline,
    }),
  });

  const snapshot = query.data;
  const trips = snapshot?.trips || [];
  const hasCachedSnapshot = Boolean(snapshot?.offline && Array.isArray(snapshot.trips));
  const isOfflineReadOnly = Boolean(user?.__offlineProfile || !isOnline || hasCachedSnapshot);
  const isOfflineUnavailable = (isOfflineReadOnly && !snapshot && !query.isLoading)
    || query.error instanceof OfflineSnapshotUnavailableError;
  return { ...query, user, trips, snapshot, hasCachedSnapshot, isOfflineReadOnly, isOfflineUnavailable, isOnline };
}
