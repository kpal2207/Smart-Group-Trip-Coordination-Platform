import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Compass, Plus, RotateCw, UserPlus } from 'lucide-react';
import TravelNav from '../components/TravelNav';
import TripCard from '../components/TripCard';
import { useMyTrips } from '../hooks/useMyTrips';
import { sortTripsForDisplay, tripPhase } from '../utils/tripTiming';

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'live', label: 'Live' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'ended', label: 'Past' },
];

const MyTrips = () => {
  const {
    user, trips, isLoading, error, refetch, isFetching, hasCachedSnapshot, isOfflineReadOnly, isOfflineUnavailable, snapshot,
  } = useMyTrips();
  const [filter, setFilter] = useState('all');
  const errorMsg = error?.response?.data?.detail || error?.message;

  const counts = useMemo(() => trips.reduce((total, trip) => {
    total[tripPhase(trip)] += 1;
    return total;
  }, { live: 0, upcoming: 0, ended: 0 }), [trips]);
  const visible = useMemo(
    () => sortTripsForDisplay(trips).filter((trip) => filter === 'all' || tripPhase(trip) === filter),
    [trips, filter],
  );

  return (
    <div className="page">
      <TravelNav />
      {hasCachedSnapshot && (
        <div className="alert alert-info" role="status">
          You’re offline. Showing your saved trips — changes are paused until you reconnect.
        </div>
      )}
      {isOfflineReadOnly && snapshot && !hasCachedSnapshot && (
        <div className="alert alert-warning" role="status">
          Connection lost. Showing what was already loaded; it is read-only and not saved for offline use.
        </div>
      )}
      {isOfflineUnavailable && (
        <div className="alert alert-error" role="status">
          {isOfflineReadOnly
            ? 'No saved offline copy of your trips is available on this device. Reconnect to load them.'
            : 'Your trips could not be loaded. Check your connection and try again.'}
        </div>
      )}

      <header className="page-header">
        <div>
          <span className="eyebrow">Your journeys</span>
          <h1 className="page-title">Trips</h1>
          <p className="page-subtitle">Every trip you’re hosting or have joined, live ones first.</p>
        </div>
        <div className="page-actions">
          <button type="button" onClick={() => refetch()} className="btn btn-ghost btn-sm"
            disabled={isFetching || Boolean(user?.__offlineProfile)}>
            <RotateCw size={16} className={isFetching ? 'spin' : ''} aria-hidden="true" />
            {isFetching ? 'Refreshing…' : 'Refresh'}
          </button>
          {!isOfflineReadOnly && (
            <>
              <Link to="/trips/join" className="btn btn-secondary btn-sm"><UserPlus size={16} aria-hidden="true" />Join with code</Link>
              <Link to="/trips/create" className="btn btn-primary btn-sm"><Plus size={16} aria-hidden="true" />New trip</Link>
            </>
          )}
        </div>
      </header>

      {errorMsg && !isOfflineUnavailable && (
        <div className="alert alert-error" role="alert">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => refetch()} className="btn btn-secondary btn-sm"
            disabled={Boolean(user?.__offlineProfile)}>Retry</button>
        </div>
      )}

      {trips.length > 0 && (
        <div className="segmented" role="tablist" aria-label="Filter trips">
          {FILTERS.map(({ id, label }) => (
            <button key={id} type="button" role="tab" aria-selected={filter === id}
              className="segmented__item" onClick={() => setFilter(id)}>
              {label}
              <span className="segmented__count">{id === 'all' ? trips.length : counts[id]}</span>
            </button>
          ))}
        </div>
      )}

      {isLoading ? (
        <div className="trip-grid" aria-busy="true" aria-label="Loading trips">
          {[0, 1, 2].map((key) => <div key={key} className="skeleton trip-tile-skeleton" />)}
        </div>
      ) : isOfflineUnavailable ? null : trips.length === 0 ? (
        <div className="empty-state">
          <span className="empty-state__icon" aria-hidden="true"><Compass size={22} /></span>
          <h2 className="empty-state__title">{hasCachedSnapshot ? 'No trips in the saved copy' : 'Your first trip starts here'}</h2>
          <p className="empty-state__text">
            {hasCachedSnapshot
              ? 'The last offline copy on this device had no trips.'
              : 'Create a trip and share its code, or join a friend’s trip with the code they sent you.'}
          </p>
          {!isOfflineReadOnly && (
            <div className="btn-group" style={{ justifyContent: 'center' }}>
              <Link to="/trips/create" className="btn btn-primary">Plan a trip</Link>
              <Link to="/trips/join" className="btn btn-secondary">Join with a code</Link>
            </div>
          )}
        </div>
      ) : visible.length === 0 ? (
        <p className="muted-note">No {FILTERS.find(({ id }) => id === filter)?.label.toLowerCase()} trips.</p>
      ) : (
        <div className="trip-grid stagger">
          {visible.map((trip) => <TripCard key={trip.id} trip={trip} userId={user?.id} />)}
        </div>
      )}
    </div>
  );
};

export default MyTrips;
