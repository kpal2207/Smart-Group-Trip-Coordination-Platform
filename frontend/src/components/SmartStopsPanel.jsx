import React, { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { getTripSmartStops } from '../api/trip';
import LocationPicker from './LocationPicker';

const CATEGORY_OPTIONS = [
  { value: 'fuel', label: 'Fuel' },
  { value: 'ev', label: 'EV charging' },
  { value: 'food', label: 'Food' },
  { value: 'rest', label: 'Rest stops' },
];

const CATEGORY_LABELS = {
  fuel: 'Fuel',
  ev: 'EV charging',
  food: 'Food',
  rest: 'Rest stop',
};

const SEARCH_LABELS = {
  fuel: 'fuel stops',
  ev: 'EV charging stops',
  food: 'food stops',
  rest: 'rest stops',
};

export default function SmartStopsPanel({
  tripId, origin, originLabel, canSetMeetingPoint, isSaving, onSelect, onSave,
}) {
  const [category, setCategory] = useState('fuel');
  const [manualOrigin, setManualOrigin] = useState(null);
  const [pickingOrigin, setPickingOrigin] = useState(false);
  const searchOrigin = manualOrigin ?? origin;
  const searchLabel = manualOrigin?.name ?? originLabel;
  const lookup = useMutation({
    networkMode: 'always',
    mutationFn: ({ tripId: searchTripId, latitude, longitude, category: stopCategory }) =>
      getTripSmartStops(searchTripId, { latitude, longitude, category: stopCategory }).then((response) => response.data),
  });
  const { reset, variables } = lookup;
  const isCurrentSearch = Boolean(searchOrigin && variables && variables.tripId === tripId
    && variables.latitude === searchOrigin.latitude && variables.longitude === searchOrigin.longitude
    && variables.label === searchLabel);
  useEffect(() => {
    if (variables && !isCurrentSearch) reset();
  }, [isCurrentSearch, reset, variables]);

  const isSearching = isCurrentSearch && lookup.isPending;
  const error = isCurrentSearch ? lookup.error : null;
  const result = isCurrentSearch && lookup.isSuccess ? lookup.data : null;
  const hasStopsResult = result?.source === 'overpass' || result?.source === 'cache';
  const isUnavailable = error || result?.source === 'unavailable';
  const searchedCategory = lookup.variables?.category;
  const searchedLabel = SEARCH_LABELS[searchedCategory] || 'stops';
  const activeSearchLabel = SEARCH_LABELS[category] || 'stops';

  return (
    <section className="smart-stops" aria-labelledby="smart-stops-heading">
      <div className="smart-stops-header">
        <h3 id="smart-stops-heading">Smart Stops</h3>
        <div className="smart-stops-controls">
          <label className="smart-stops-category">
            <span>Category</span>
            <select
              value={category}
              disabled={isSearching}
              onChange={(event) => { setCategory(event.target.value); lookup.reset(); }}
            >
              {CATEGORY_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={!searchOrigin || isSearching}
            onClick={() => lookup.mutate({ ...searchOrigin, tripId, category, label: searchLabel })}
          >
            {isSearching ? 'Searching…' : 'Find nearby stops'}
          </button>
        </div>
      </div>
      <div className="smart-stops-controls">
        <button type="button" className="btn btn-secondary btn-sm" disabled={isSearching} onClick={() => setPickingOrigin(true)}>
          {manualOrigin ? 'Change search location' : 'Choose search location'}
        </button>
        {manualOrigin && origin && (
          <button type="button" className="btn btn-ghost btn-sm" disabled={isSearching}
            onClick={() => { setManualOrigin(null); lookup.reset(); }}>
            Use default location
          </button>
        )}
      </div>
      {pickingOrigin && (
        <LocationPicker open title="Choose a Smart Stops search location" initialValue={searchOrigin}
          confirmLabel="Use search location" onClose={() => setPickingOrigin(false)}
          onConfirm={(location) => {
            setManualOrigin(location);
            lookup.reset();
            setPickingOrigin(false);
          }} />
      )}
      {!searchOrigin && <p role="status">Choose a point on the map to find nearby stops.</p>}
      {searchOrigin && isSearching && (
        <p role="status">
          Searching for {SEARCH_LABELS[lookup.variables?.category] || activeSearchLabel} near{' '}
          {lookup.variables?.label || searchLabel}…
        </p>
      )}
      {searchOrigin && !isSearching && !result && !error && (
        <p>Search near {searchLabel} by category (2 km first, expanding to 5 km if needed).</p>
      )}
      {isUnavailable && (
        <p role="status">{error?.response?.status === 429
          ? 'Too many Smart Stops searches. Wait a moment and try again.'
          : 'Nearby place results are temporarily unavailable. Try again shortly.'}</p>
      )}
      {hasStopsResult && (
        <>
          <p role="status" className="smart-stops-status">
            {result.source === 'cache' && (
              <>
                <span className="smart-stops-cache-badge">Cached results</span>{' '}
              </>
            )}
            {result.stops.length > 0
              ? result.source === 'cache'
                ? `Showing recent cached ${searchedLabel} near ${lookup.variables.label}, ranked by straight-line distance (within ${result.radius_m / 1000} km).`
                : `Showing ${searchedLabel} within ${result.radius_m / 1000} km of ${lookup.variables.label}, ranked by straight-line distance.`
              : `No ${searchedLabel} found within ${result.radius_m / 1000} km of ${lookup.variables.label}.`}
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
