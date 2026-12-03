import React from 'react';
import { Link } from 'react-router-dom';
import { CalendarDays, MapPin } from 'lucide-react';
import DestinationArt from './ui/DestinationArt';
import { formatTripDates, phaseLabel, tripPhase } from '../utils/tripTiming';

const PHASE_BADGE = { live: 'badge--live', upcoming: 'badge--accent', ended: '' };

/** Immersive trip card: destination artwork, live status and the essentials. */
const TripCard = ({ trip, userId = null, featured = false }) => {
  if (!trip) return null;
  const phase = tripPhase(trip);
  const isHost = userId != null && trip.host_id === userId;

  return (
    <article className={`trip-tile${featured ? ' trip-tile--featured' : ''}`} data-phase={phase}>
      <Link to={`/trips/${trip.id}`} className="trip-tile__link" aria-label={`Open ${trip.title}`}>
        <div className="trip-tile__media">
          <DestinationArt
            destination={trip.destination}
            title={trip.title}
            lat={trip.meeting_point_lat}
            lng={trip.meeting_point_lng}
            coverUrl={trip.cover_photo_url || trip.cover_image_url}
            loading="lazy"
            sizes="(max-width: 760px) 100vw, 360px"
          />
          <span className={`badge ${PHASE_BADGE[phase]} trip-tile__status`}>
            {phase === 'live' && <span className="status-dot status-dot--live" aria-hidden="true" />}
            {phaseLabel(trip)}
          </span>
          {isHost && <span className="badge trip-tile__role">Host</span>}
        </div>
        <div className="trip-tile__body">
          <h3 className="trip-tile__title">{trip.title}</h3>
          <p className="trip-tile__meta"><MapPin size={14} aria-hidden="true" />{trip.destination}</p>
          <p className="trip-tile__meta"><CalendarDays size={14} aria-hidden="true" />{formatTripDates(trip)}</p>
        </div>
      </Link>
      <footer className="trip-tile__footer">
        <span className="trip-code-pill" title="Share this code so friends can join">
          <span className="sr-only">Join code </span>{trip.trip_code}
        </span>
        <Link to={`/trips/${trip.id}`} className="btn btn-ghost btn-sm" tabIndex={-1} aria-hidden="true">Open</Link>
      </footer>
    </article>
  );
};

export default TripCard;
