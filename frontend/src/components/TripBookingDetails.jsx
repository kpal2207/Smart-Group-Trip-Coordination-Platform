import React from 'react';
import {
  BOOKING_CATEGORIES,
  BOOKING_STATUSES,
  formatLocalTimeShort,
  formatUtcDate,
} from '../utils/tripRecords';

export default function TripBookingDetails({ booking, showDate = false }) {
  const shortTime = formatLocalTimeShort(booking.local_time);

  return (
    <div className="trip-booking-details">
      <strong>{booking.title}</strong>
      <p>
        {BOOKING_CATEGORIES[booking.category]} · {BOOKING_STATUSES[booking.status]}
        {showDate && (
          <>
            {' '}
            · <time dateTime={booking.start_date}>{formatUtcDate(booking.start_date)}</time>
          </>
        )}
        {booking.end_date && booking.end_date !== booking.start_date && (
          <>
            {' '}
            · until <time dateTime={booking.end_date}>{formatUtcDate(booking.end_date)}</time>
          </>
        )}
        {shortTime && (
          <>
            {' '}
            · <time dateTime={booking.local_time}>{shortTime}</time> local time
          </>
        )}
      </p>
      {showDate && booking.confirmation && (
        <p>
          Confirmation <code>{booking.confirmation}</code>
        </p>
      )}
    </div>
  );
}
