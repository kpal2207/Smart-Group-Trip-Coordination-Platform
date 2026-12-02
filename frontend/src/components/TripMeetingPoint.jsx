import React from 'react';
import { MapPin } from 'lucide-react';

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });

export default function TripMeetingPoint({ destination, nextStop, showDirections = true }) {
  const position = nextStop ? [nextStop.latitude, nextStop.longitude] : destination?.position;
  const directionsUrl = position &&
    `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(position.join(','))}`;

  return (
    <div className="trip-planner-meeting">
      <MapPin size={18} aria-hidden="true" />
      <div>
        <h3>{nextStop ? 'Next stop' : 'Meeting point'}</h3>
        <p>{nextStop?.title ?? destination?.name ?? 'No meeting point has been set.'}</p>
        {nextStop && (
          <p>
            <time dateTime={nextStop.stop_date}>{dateFormat.format(new Date(`${nextStop.stop_date}T00:00:00Z`))}</time>
            {nextStop.local_time && <> · <time dateTime={nextStop.local_time}>{nextStop.local_time.slice(0, 5)}</time> local time</>}
          </p>
        )}
      </div>
      {showDirections && directionsUrl && <a className="btn btn-secondary btn-sm" href={directionsUrl} target="_blank" rel="noreferrer">Directions</a>}
    </div>
  );
}
