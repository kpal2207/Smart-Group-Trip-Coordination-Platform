import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CalendarDays, Compass, MapPin, Navigation, PlusCircle, Radio, UserPlus, Wallet } from 'lucide-react';
import TripCard from '../components/TripCard';
import DestinationArt from '../components/ui/DestinationArt';
import { useMyTrips } from '../hooks/useMyTrips';
import { formatTripDates, phaseLabel, sortTripsForDisplay, tripPhase } from '../utils/tripTiming';

function greeting(date = new Date()) {
  const hour = date.getHours();
  if (hour < 5) return 'Good evening';
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

function FeaturedTrip({ trip, userId }) {
  const phase = tripPhase(trip);
  const isLive = phase === 'live';
  return (
    <section className={`hero-trip${isLive ? ' hero-trip--live' : ''}`} aria-labelledby="hero-trip-title">
      <div className="hero-trip__art">
        <DestinationArt
          destination={trip.destination}
          title={trip.title}
          lat={trip.meeting_point_lat}
          lng={trip.meeting_point_lng}
          coverUrl={trip.cover_photo_url || trip.cover_image_url}
          loading="eager"
          sizes="(max-width: 760px) 100vw, 420px"
        />
      </div>
      <div className="hero-trip__content">
        <span className={`badge ${isLive ? 'badge--live' : 'badge--accent'}`}>
          {isLive && <span className="status-dot status-dot--live" aria-hidden="true" />}
          {isLive ? 'On the road' : 'Next up'} · {phaseLabel(trip)}
        </span>
        <h2 id="hero-trip-title" className="hero-trip__title">{trip.title}</h2>
        <p className="hero-trip__meta">
          <span><MapPin size={16} aria-hidden="true" />{trip.destination}</span>
          <span><CalendarDays size={16} aria-hidden="true" />{formatTripDates(trip)}</span>
        </p>
        <div className="hero-trip__actions">
          {isLive ? (
            <>
              <Link to={`/trips/${trip.id}?tab=convoy`} className="btn btn-primary"><Navigation size={16} aria-hidden="true" />Open live convoy</Link>
              <Link to={`/trips/${trip.id}?tab=plan`} className="btn btn-secondary">Today’s plan</Link>
            </>
          ) : (
            <>
              <Link to={`/trips/${trip.id}?tab=plan`} className="btn btn-primary">Continue planning<ArrowRight size={16} aria-hidden="true" /></Link>
              <Link to={`/trips/${trip.id}?tab=rsvp`} className="btn btn-secondary">Who’s coming</Link>
            </>
          )}
          {trip.host_id === userId && <span className="badge">You’re hosting</span>}
        </div>
      </div>
    </section>
  );
}

const Home = () => {
  const { user, trips, isLoading, isOfflineReadOnly, hasCachedSnapshot } = useMyTrips();
  const ordered = useMemo(() => sortTripsForDisplay(trips), [trips]);
  const featured = ordered.find((trip) => tripPhase(trip) !== 'ended');
  const others = ordered.filter((trip) => trip !== featured).slice(0, 6);
  const liveCount = trips.filter((trip) => tripPhase(trip) === 'live').length;
  const upcomingCount = trips.filter((trip) => tripPhase(trip) === 'upcoming').length;
  const firstName = (user?.name || 'traveller').split(' ')[0];

  return (
    <div className="page page--wide dashboard">
      <header className="page-header">
        <div>
          <span className="eyebrow">{new Intl.DateTimeFormat('en', { weekday: 'long', month: 'long', day: 'numeric' }).format(new Date())}</span>
          <h1 className="page-title">{greeting()}, {firstName}</h1>
          <p className="page-subtitle">
            {liveCount
              ? `${liveCount === 1 ? 'A trip is' : `${liveCount} trips are`} live right now.`
              : upcomingCount
                ? `You have ${upcomingCount} upcoming ${upcomingCount === 1 ? 'trip' : 'trips'}.`
                : 'Plan the next trip with your crew.'}
          </p>
        </div>
        {!isOfflineReadOnly && (
          <div className="page-actions">
            <Link to="/trips/join" className="btn btn-secondary"><UserPlus size={16} aria-hidden="true" />Join with code</Link>
            <Link to="/trips/create" className="btn btn-primary"><PlusCircle size={16} aria-hidden="true" />Plan a trip</Link>
          </div>
        )}
      </header>

      {hasCachedSnapshot && <div className="alert alert-info" role="status">You’re offline — showing your saved trips.</div>}

      {isLoading ? (
        <div className="skeleton hero-skeleton" aria-busy="true" aria-label="Loading your trips" />
      ) : featured ? (
        <FeaturedTrip trip={featured} userId={user?.id} />
      ) : (
        <section className="empty-state empty-state--hero">
          <span className="empty-state__icon" aria-hidden="true"><Compass size={22} /></span>
          <h2 className="empty-state__title">Where to next?</h2>
          <p className="empty-state__text">
            Create a trip to plan the route, split costs and travel together with live convoy tracking — or join a friend’s trip with their code.
          </p>
          {!isOfflineReadOnly && (
            <div className="btn-group" style={{ justifyContent: 'center' }}>
              <Link to="/trips/create" className="btn btn-primary">Plan a trip</Link>
              <Link to="/trips/join" className="btn btn-secondary">Join with a code</Link>
            </div>
          )}
        </section>
      )}

      <section className="section" aria-labelledby="capabilities-title">
        <h2 id="capabilities-title" className="sr-only">What you can do</h2>
        <div className="feature-strip stagger">
          <div className="feature-strip__item"><span className="feature-strip__icon"><CalendarDays size={18} aria-hidden="true" /></span><div><strong>Shared plan</strong><p>Itinerary, bookings and lists everyone can see.</p></div></div>
          <div className="feature-strip__item"><span className="feature-strip__icon"><Radio size={18} aria-hidden="true" /></span><div><strong>Live convoy</strong><p>See each car on the map, with private ghost mode.</p></div></div>
          <div className="feature-strip__item"><span className="feature-strip__icon"><Wallet size={18} aria-hidden="true" /></span><div><strong>Fair splits</strong><p>Track costs and settle up with fewer payments.</p></div></div>
        </div>
      </section>

      {others.length > 0 && (
        <section className="section" aria-labelledby="more-trips-title">
          <div className="section-header">
            <h2 id="more-trips-title" className="section-title">{featured ? 'More trips' : 'Past trips'}</h2>
            <Link to="/trips" className="section-link">View all trips</Link>
          </div>
          <div className="trip-grid stagger">
            {others.map((trip) => <TripCard key={trip.id} trip={trip} userId={user?.id} />)}
          </div>
        </section>
      )}
    </div>
  );
};

export default Home;
