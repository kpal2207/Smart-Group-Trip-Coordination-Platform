import React, { useContext, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RotateCw, UserPlus, Plus } from 'lucide-react';
import { getMyTrips } from '../api/trip';
import TripCard from '../components/TripCard';
import { AuthContext } from '../context/AuthContext';
import { offlineTripCache } from '../utils/offlineTripCache';
import { ACTIVE_USER_STORAGE_KEY, loadMyTripsSnapshot, OfflineSnapshotUnavailableError, OFFLINE_SNAPSHOT_QUERY_NETWORK_MODE } from '../utils/offlineTripQueries';

const MyTrips = () => {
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

  const {
    data: tripSnapshot,
    isLoading,
    error,
    refetch,
    isFetching,
  } = useQuery({
    queryKey: ['myTrips', user?.id],
    enabled: Boolean(user?.id),
    networkMode: OFFLINE_SNAPSHOT_QUERY_NETWORK_MODE,
    refetchOnReconnect: true,
    queryFn: ({ signal }) => loadMyTripsSnapshot({
      user,
      fetchTrips: getMyTrips,
      cache: offlineTripCache,
      getActiveUserId: () => localStorage.getItem(ACTIVE_USER_STORAGE_KEY),
      signal,
      isOnline,
    }),
  });

  const trips = tripSnapshot?.trips || [];
  const hasCachedSnapshot = Boolean(tripSnapshot?.offline && Array.isArray(tripSnapshot.trips));
  const isOfflineReadOnly = Boolean(user?.__offlineProfile || !isOnline || hasCachedSnapshot);
  const isOfflineUnavailable = (isOfflineReadOnly && !tripSnapshot && !isLoading) || error instanceof OfflineSnapshotUnavailableError;
  const errorMsg = error?.response?.data?.detail || error?.message;

  return (
    <div className="trip-page-container">
      {hasCachedSnapshot && (
        <div className="alert alert-success" role="status">
          Offline saved copy — trip overview is read-only until you reconnect.
        </div>
      )}
      {isOfflineReadOnly && tripSnapshot && !hasCachedSnapshot && (
        <div className="alert alert-error" role="status">
          Connection unavailable — showing data already loaded in this tab. It is read-only and is not a saved offline copy.
        </div>
      )}
      {isOfflineUnavailable && (
        <div className="alert alert-error" role="status">
          {isOfflineReadOnly
            ? 'No saved offline trip overview is available for this account. Reconnect to load your trips.'
            : 'Trip overview is unavailable. Please retry your connection.'}
        </div>
      )}

      <div className="page-header">
        <div>
          <h1>My Trips</h1>
          <p style={{ color: 'var(--text-muted)' }}>
            Manage the group trips you are hosting or have joined.
          </p>
        </div>
        <div className="page-header-actions">
          <button
            type="button"
            onClick={() => refetch()}
            className="btn btn-secondary btn-sm"
            disabled={isFetching || Boolean(user?.__offlineProfile)}
          >
            <RotateCw size={14} className={isFetching ? 'spin' : ''} style={{ marginRight: '6px' }} />
            {isFetching ? 'Refreshing...' : 'Refresh'}
          </button>
          {!isOfflineReadOnly && (
            <Link to="/trips/join" className="btn btn-secondary btn-sm">
              <UserPlus size={14} style={{ marginRight: '6px' }} />
              Join Trip
            </Link>
          )}
          {!isOfflineReadOnly && (
            <Link to="/trips/create" className="btn btn-primary btn-sm">
              <Plus size={14} style={{ marginRight: '6px' }} />
              Create Trip
            </Link>
          )}
        </div>
      </div>

      {errorMsg && !isOfflineUnavailable && (
        <div className="alert alert-error">
          <p>{errorMsg}</p>
          <button
            type="button"
            onClick={() => refetch()}
            className="btn btn-secondary btn-sm"
            style={{ marginTop: '10px' }}
            disabled={Boolean(user?.__offlineProfile)}
          >
            Retry
          </button>
        </div>
      )}

      {isLoading ? (
        <div className="loading-container" style={{ height: '300px' }}>
          <div className="spinner"></div>
          <p>Loading your trips...</p>
        </div>
      ) : isOfflineUnavailable ? null : trips.length === 0 ? (
        <div className="empty-state">
          <h3>{hasCachedSnapshot ? 'No trips in the saved copy' : 'No trips yet'}</h3>
          <p>
            {hasCachedSnapshot
              ? 'The last saved offline overview did not contain any trips.'
              : "You haven't created or joined any trips yet. Get started now!"}
          </p>
          {!isOfflineReadOnly && (
            <div className="btn-group" style={{ justifyContent: 'center' }}>
              <Link to="/trips/create" className="btn btn-primary">Create a Trip</Link>
              <Link to="/trips/join" className="btn btn-secondary">Join with a Code</Link>
            </div>
          )}
        </div>
      ) : (
        <div className="trip-grid">
          {trips.map((trip) => <TripCard key={trip.id} trip={trip} />)}
        </div>
      )}
    </div>
  );
};

export default MyTrips;
