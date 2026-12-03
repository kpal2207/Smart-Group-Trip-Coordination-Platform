import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createSavedPlace, deleteSavedPlace, getSavedPlaces, itineraryQueryKey, scheduleSavedPlace } from '../api/itinerary';
import SmartStopsPanel from './SmartStopsPanel';
import { LocationField } from './LocationPicker';

const categories = {
  fuel: 'Fuel', ev: 'EV charging', food: 'Food', rest: 'Rest stop', lodging: 'Lodging', sight: 'Sight', other: 'Other',
};

function CategoryOptions() {
  return Object.entries(categories).map(([key, label]) => <option key={key} value={key}>{label}</option>);
}

export default function SavedPlacesPanel({ trip, userId, canEdit, searchOrigin, searchOriginLabel }) {
  const queryClient = useQueryClient();
  const placesKey = ['trip-saved-places', trip.id, userId];
  const [showManual, setShowManual] = useState(false);
  const [manualPin, setManualPin] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const places = useQuery({
    queryKey: placesKey, staleTime: 0, refetchOnWindowFocus: true,
    queryFn: ({ signal }) => getSavedPlaces(trip.id, { signal }).then(({ data }) => data),
  });
  const change = useMutation({
    mutationFn: ({ request }) => request(), networkMode: 'always',
    onSuccess: () => { setShowManual(false); setManualPin(null); setConfirmRemove(false); },
    onSettled: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: placesKey }),
      queryClient.invalidateQueries({ queryKey: itineraryQueryKey(trip.id, userId) }),
    ]),
  });
  const matching = (places.data ?? []).filter((place) =>
    (!category || place.category === category) &&
    `${place.name} ${place.location ?? ''}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));

  const saveManual = (event) => {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    const payload = {
      ...fields,
      location: fields.location.trim() || manualPin?.address?.slice(0, 200) || null,
      latitude: manualPin?.latitude ?? null,
      longitude: manualPin?.longitude ?? null,
    };
    change.mutate({ request: () => createSavedPlace(trip.id, payload), notice: 'Place saved.' });
  };

  return (
    <section className="saved-places" aria-labelledby="saved-places-title">
      <header className="saved-places-header">
        <h2 id="saved-places-title">Saved Places</h2>
        {canEdit && (
          <button type="button" className="btn btn-secondary btn-sm" aria-expanded={showManual} disabled={change.isPending}
            onClick={() => setShowManual((value) => !value)}>
            {showManual ? 'Cancel' : 'Add place'}
          </button>
        )}
      </header>
      <div className="saved-places-content">
        {canEdit && (
          <>
            {showManual && (
              <form className="trip-plan-editor" aria-label="Add saved place" onSubmit={saveManual}>
                <fieldset disabled={change.isPending}>
                  <label className="trip-plan-wide">Name<input name="name" required pattern={'.*\\S.*'} maxLength={200} /></label>
                  <label className="trip-plan-wide">Location (optional)<input name="location" maxLength={200} /></label>
                  <label className="trip-plan-wide">Category<select name="category" defaultValue="other"><CategoryOptions /></select></label>
                  <div className="trip-plan-wide">
                    <LocationField label="Map pin (optional)" value={manualPin} onChange={setManualPin}
                      pickerTitle="Pin this place on the map" />
                  </div>
                  <div className="trip-plan-wide"><button type="submit" className="btn btn-primary btn-sm">Save place</button></div>
                </fieldset>
              </form>
            )}
            <details className="saved-places-discovery">
              <summary>Find nearby places</summary>
              <SmartStopsPanel
                tripId={trip.id}
                origin={searchOrigin}
                originLabel={searchOriginLabel}
                isSaving={change.isPending}
                onSave={({ name, category: stopCategory, latitude, longitude }) => change.mutate({
                  request: () => createSavedPlace(trip.id, { name, category: stopCategory, latitude, longitude }),
                  notice: 'Place saved.',
                })}
              />
            </details>
          </>
        )}
        {change.isPending && <p role="status">Saving changes…</p>}
        {change.isSuccess && <p role="status">{change.variables.notice}</p>}
        {change.isError && (
          <p role="alert" className="error-text">{typeof change.error?.response?.data?.detail === 'string'
            ? change.error.response.data.detail : 'Could not save the change. Check the date and enter both coordinates or leave both blank.'}</p>
        )}
        <div className="saved-places-filters">
          <label>Search places<input type="search" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
          <label>Category filter<select value={category} onChange={(event) => setCategory(event.target.value)}><option value="">All categories</option><CategoryOptions /></select></label>
        </div>
        {places.isPending && <p role="status">Loading saved places…</p>}
        {places.isError && <p role="alert">Could not load saved places. <button type="button" className="btn btn-secondary btn-sm" onClick={() => places.refetch()}>Retry</button></p>}
        {places.isSuccess && (
          matching.length === 0 ? <p>{places.data.length ? 'No places match these filters.' : 'No saved places yet.'}</p> : (
            <ul className="saved-places-list">
              {matching.map((place) => (
                <li key={place.id}>
                  <strong>{place.name}</strong>
                  <p>{categories[place.category]}{place.location && ` · ${place.location}`}</p>
                  {canEdit && (
                    <button type="button" className="btn btn-secondary btn-sm" aria-expanded={selectedId === place.id} disabled={change.isPending}
                      aria-label={`Actions for ${place.name}`} onClick={() => { setSelectedId(selectedId === place.id ? null : place.id); setConfirmRemove(false); }}>
                      Actions
                    </button>
                  )}
                  {canEdit && selectedId === place.id && (
                    <div className="saved-place-actions">
                      <form aria-label={`Schedule ${place.name}`} onSubmit={(event) => {
                        event.preventDefault();
                        const day = new FormData(event.currentTarget).get('day');
                        change.mutate({ request: () => scheduleSavedPlace(trip.id, place.id, day), notice: 'Place added to the itinerary.' });
                      }}>
                        <label>Trip date<input name="day" type="date" defaultValue={trip.start_date} min={trip.start_date} max={trip.end_date} required /></label>
                        <button type="submit" className="btn btn-primary btn-sm" disabled={change.isPending}>Schedule place</button>
                      </form>
                      {confirmRemove ? (
                        <div className="trip-plan-actions">
                          <span>Scheduled stops will stay on the itinerary.</span>
                          <button type="button" className="btn btn-secondary btn-sm" disabled={change.isPending} onClick={() => change.mutate({
                            request: () => deleteSavedPlace(trip.id, place.id), notice: 'Saved place removed.',
                          })}>Confirm removal</button>
                          <button type="button" className="btn btn-secondary btn-sm" disabled={change.isPending} onClick={() => setConfirmRemove(false)}>Cancel</button>
                        </div>
                      ) : <button type="button" className="btn btn-secondary btn-sm" disabled={change.isPending} onClick={() => setConfirmRemove(true)}>Remove from saved places</button>}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )
        )}
      </div>
    </section>
  );
}
