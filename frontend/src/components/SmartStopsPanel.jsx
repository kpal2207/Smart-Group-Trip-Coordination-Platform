import React from 'react';
import { useMutation } from '@tanstack/react-query';
import { getTripSmartStops } from '../api/trip';

const CATEGORY_LABELS = {
  fuel: 'Fuel',
  ev: 'EV charging',
  food: 'Food',
  rest: 'Rest stop',
};

export default function SmartStopsPanel({
  tripId, origin, originLabel, canSetMeetingPoint, isSaving, onSelect, onSave,
}) {
  const lookup = useMutation({
    mutationFn: ({ latitude, longitude }) =>
      getTripSmartStops(tripId, { latitude, longitude }).then((response) => response.data),
  });
  const result = lookup.isSuccess ? lookup.data : null;

  return (
    <section className="smart-stops" aria-labelledby="smart-stops-heading">
      <div className="smart-stops-header">
        <h3 id="smart-stops-heading">Smart Stops</h3>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={!origin || lookup.isPending}
          onClick={() => lookup.mutate({ ...origin, label: originLabel })}
        >
          {lookup.isPending ? 'Searching…' : 'Find nearby stops'}
        </button>
      </div>
      {!origin && <p>Search is available when you have a live location or the trip has a meeting point.</p>}
      {origin && !result && <p>Search near {originLabel} for fuel, EV charging, food, and rest stops.</p>}
      {(lookup.isError || result?.source === 'unavailable') && (
        <p role="status">Smart Stops is temporarily unavailable. Try again in a moment.</p>
      )}
      {result?.source === 'overpass' && (
        <>
          <p role="status">
            {result.stops.length
              ? `Stops near ${lookup.variables.label}, ranked by straight-line distance.`
              : `No stops found within ${result.radius_m / 1000} km of ${lookup.variables.label}.`}
          </p>
          {result.stops.length > 0 && (
            <ol className="smart-stops-list">
              {result.stops.map((stop) => (
                <li key={stop.id}>
                  <div>
                    <strong>{stop.name}</strong>
                    <div>{CATEGORY_LABELS[stop.category]} · {(stop.distance_m / 1000).toFixed(1)} km</div>
                  </div>
                  {canSetMeetingPoint && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={isSaving}
                      aria-label={`Set ${stop.name} as meeting point`}
                      onClick={() => onSelect(stop)}
                    >
                      Set as meeting point
                    </button>
                  )}
                  {onSave && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={isSaving}
                      aria-label={`Save ${stop.name} to places`}
                      onClick={() => onSave(stop)}
                    >
                      Save place
                    </button>
                  )}
                </li>
              ))}
            </ol>
          )}
          <small>Data © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a></small>
        </>
      )}
    </section>
  );
}
