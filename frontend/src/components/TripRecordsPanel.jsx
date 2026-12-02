import React, { useState } from 'react';
import TripBookingsPanel from './TripBookingsPanel';
import TripTransportPanel from './TripTransportPanel';
import '../styles/bookings.css';

export default function TripRecordsPanel(props) {
  const [view, setView] = useState('reservations');

  return (
    <div className="trip-records-panel">
      <div className="trip-plan-actions" role="group" aria-label="Booking type">
        <button
          type="button"
          className={`btn btn-sm ${view === 'reservations' ? 'btn-primary' : 'btn-secondary'}`}
          aria-pressed={view === 'reservations'}
          onClick={() => setView('reservations')}
        >
          Reservations
        </button>
        <button
          type="button"
          className={`btn btn-sm ${view === 'transport' ? 'btn-primary' : 'btn-secondary'}`}
          aria-pressed={view === 'transport'}
          onClick={() => setView('transport')}
        >
          Transport
        </button>
      </div>
      {view === 'reservations' ? <TripBookingsPanel {...props} /> : <TripTransportPanel {...props} />}
    </div>
  );
}
