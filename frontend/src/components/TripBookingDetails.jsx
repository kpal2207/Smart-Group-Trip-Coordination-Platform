import React from 'react';

const labels = { lodging: 'Lodging', parking: 'Parking', activity: 'Activity' };
const statuses = { planned: 'Planned', confirmed: 'Confirmed', cancelled: 'Cancelled' };
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });
const labelDate = (date) => dateFormat.format(new Date(`${date}T00:00:00Z`));

export default function TripBookingDetails({ booking, showDate = false }) {
  return (
    <div className="trip-booking-details">
      <strong>{booking.title}</strong>
      <p>
        {labels[booking.category]} · {statuses[booking.status]}
        {showDate && <> · <time dateTime={booking.start_date}>{labelDate(booking.start_date)}</time></>}
        {booking.end_date && booking.end_date !== booking.start_date && <> · until <time dateTime={booking.end_date}>{labelDate(booking.end_date)}</time></>}
        {booking.local_time && <> · <time dateTime={booking.local_time}>{booking.local_time.slice(0, 5)}</time> local time</>}
      </p>
      {showDate && booking.confirmation && <p>Confirmation <code>{booking.confirmation}</code></p>}
    </div>
  );
}
