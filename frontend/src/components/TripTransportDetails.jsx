import React from 'react';
import {
  TRANSPORT_CATEGORIES,
  formatLocalTimeShort,
  formatUtcDate,
} from '../utils/tripRecords';

export const transportCategories = TRANSPORT_CATEGORIES;

function Endpoint({ label, local, zone, place }) {
  return (
    <p>
      {label}
      {place && ` · ${place}`} ·{' '}
      <time dateTime={local}>
        {formatUtcDate(local)} {formatLocalTimeShort(local?.slice(11))}
      </time>{' '}
      ({zone})
    </p>
  );
}

export default function TripTransportDetails({ record }) {
  return (
    <div className="trip-booking-details">
      <strong>{record.title}</strong>
      <p>{TRANSPORT_CATEGORIES[record.category]}</p>
      <Endpoint
        label="Departure"
        local={record.departure}
        zone={record.departure_zone}
        place={record.departure_place}
      />
      <Endpoint
        label="Arrival"
        local={record.arrival}
        zone={record.arrival_zone}
        place={record.arrival_place}
      />
    </div>
  );
}
