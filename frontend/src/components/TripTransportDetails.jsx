import React from 'react';

export const transportCategories = { flight: 'Flight', train: 'Train', ferry: 'Ferry', other: 'Other transport' };
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });

function Endpoint({ label, local, zone, place }) {
  return <p>{label}{place && ` · ${place}`} · <time dateTime={local}>
    {dateFormat.format(new Date(`${local.slice(0, 10)}T00:00:00Z`))} {local.slice(11, 16)}
  </time> ({zone})</p>;
}

export default function TripTransportDetails({ record }) {
  return (
    <div className="trip-booking-details">
      <strong>{record.title}</strong>
      <p>{transportCategories[record.category]}</p>
      <Endpoint label="Departure" local={record.departure} zone={record.departure_zone} place={record.departure_place} />
      <Endpoint label="Arrival" local={record.arrival} zone={record.arrival_zone} place={record.arrival_place} />
    </div>
  );
}
