import React, { useContext, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RotateCw, UserPlus, Plus } from 'lucide-react';
import { getMyTrips } from '../api/trip';
import TripCard from '../components/TripCard';
import { AuthContext } from '../context/AuthContext';
import { offlineTripCache } from '../utils/offlineTripCache';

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
  const { data: tripSnapshot, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ['myTrips', user?.id],
    enabled: Boolean(user?.id),
    queryFn: async () => {
      try {
        const response = await getMyTrips();
        const trips = response.data || [];
        await offlineTripCache.cacheMyTrips(user.id, trips).catch(() => {});
        return { trips, offline: false };
      } catch (requestError) {
        // Never use stale private data after an authorization or not-found response.
        if (requestError?.response && requestError.response.status < 500) throw requestError;
        const cachedTrips = await offlineTripCache.getMyTrips(user.id).catch(() => null);
        if (cachedTrips) return { trips: cachedTrips, offline: true };
        throw requestError;
      }
    },
  });
  const trips = tripSnapshot?.trips || [];
  const isOfflineSnapshot = Boolean(tripSnapshot?.offline) || !isOnline;

  const errorMsg = error?.response?.data?.detail || error?.message;

  return (
    <div className="trip-page-container">
      {isOfflineSnapshot && (
        <div className="alert alert-success" role="status">
          Offline saved copy — trip overview is read-only until you reconnect.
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
            disabled={isFetching}
          >
            <RotateCw size={14} className={isFetching ? 'spin' : ''} style={{ marginRight: '6px' }} />
            {isFetching ? 'Refreshing...' : 'Refresh'}
          </button>
          {!isOfflineSnapshot && (
            <Link to="/trips/join" className="btn btn-secondary btn-sm">
              <UserPlus size={14} style={{ marginRight: '6px' }} />
              Join Trip
            </Link>
          )}
          {!isOfflineSnapshot && (
            <Link to="/trips/create" className="btn btn-primary btn-sm">
              <Plus size={14} style={{ marginRight: '6px' }} />
              Create Trip
            </Link>
          )}
        </div>
      </div>

      {/* Error state */}
      {errorMsg && (
        <div className="alert alert-error">
          <p>{errorMsg}</p>
          <button
            type="button"
            onClick={() => refetch()}
            className="btn btn-secondary btn-sm"
            style={{ marginTop: '10px' }}
          >
            Retry
          </button>
        </div>
      )}

      {/* Loading state */}
      {isLoading ? (
        <div className="loading-container" style={{ height: '300px' }}>
          <div className="spinner"></div>
          <p>Loading your trips...</p>
        </div>
      ) : trips.length === 0 ? (
        /* Empty state */
        <div className="empty-state">
          <h3>No trips yet</h3>
          <p>You haven't created or joined any trips yet. Get started now!</p>
          {!isOfflineSnapshot && (
            <div className="btn-group" style={{ justifyContent: 'center' }}>
              <Link to="/trips/create" className="btn btn-primary">
                Create a Trip
              </Link>
              <Link to="/trips/join" className="btn btn-secondary">
                Join with a Code
              </Link>
            </div>
          )}
        </div>
      ) : (
        /* List state */
        <div className="trip-grid">
          {trips.map((trip) => (
            <TripCard key={trip.id} trip={trip} />
          ))}
        </div>
      )}
    </div>
  );
};

export default MyTrips;
