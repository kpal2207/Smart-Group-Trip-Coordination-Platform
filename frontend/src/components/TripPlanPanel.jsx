import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, MapPin, Plus } from 'lucide-react';
import {
  createItineraryStop,
  designateNextStop,
  deleteItineraryStop,
  itineraryQueryKey,
  reorderItineraryDay,
  updateItineraryStop,
} from '../api/itinerary';
import { validateLatLngPair } from '../utils/tripRouteUtils';
import TripBookingDetails from './TripBookingDetails';
import TripTransportDetails from './TripTransportDetails';
import '../styles/itinerary.css';

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeZone: 'UTC' });
const requestError = (error, fallback) => {
  if (error?.name === 'OfflineSnapshotUnavailableError') return error.message;
  const detail = error?.response?.data?.detail;
  return typeof detail === 'string' ? detail : fallback;
};

export default function TripPlanPanel({
  trip, userId, planQuery, canEdit, nextStopId, selectedStopId, onSelectStop, mappedDay, onSelectDay, onPlanChanged, driveEstimates,
  bookings = [], transports = [],
}) {
  const queryClient = useQueryClient();
  const queryKey = itineraryQueryKey(trip.id, userId);
  const [form, setForm] = useState(null);
  const [confirmStopId, setConfirmStopId] = useState(null);
  const change = useMutation({
    mutationFn: (request) => request(),
    networkMode: 'always',
    onSuccess: () => {
      setForm(null);
      setConfirmStopId(null);
    },
    onSettled: () => Promise.all([queryClient.invalidateQueries({ queryKey }), onPlanChanged?.()]),
  });

  const days = new Map();
  const availableStopIds = new Set();
  for (const stop of planQuery.data?.stops ?? []) {
    if (!days.has(stop.stop_date)) days.set(stop.stop_date, []);
    days.get(stop.stop_date).push(stop);
    availableStopIds.add(stop.id);
  }
  const attachedBookings = new Map();
  const dayBookings = new Map();
  for (const booking of bookings) {
    const attached = availableStopIds.has(booking.stop_id);
    const target = attached ? attachedBookings : dayBookings;
    const key = attached ? booking.stop_id : booking.start_date;
    if (!target.has(key)) target.set(key, []);
    target.get(key).push(booking);
    if (!days.has(booking.start_date)) days.set(booking.start_date, []);
  }
  const dayTransports = new Map();
  for (const record of transports) {
    const day = record.departure.slice(0, 10);
    if (!days.has(day)) days.set(day, []);
    if (!dayTransports.has(day)) dayTransports.set(day, []);
    dayTransports.get(day).push(record);
  }

  const openEditor = (stop, day = trip.start_date) => {
    change.reset();
    setConfirmStopId(null);
    setForm({
      id: stop?.id,
      title: stop?.title ?? '',
      stop_date: stop?.stop_date ?? day,
      local_time: stop?.local_time?.slice(0, 5) ?? '',
      location: stop?.location ?? '',
      notes: stop?.notes ?? '',
      kind: stop?.kind ?? 'stop',
      route_details: stop?.route_details ?? '',
    });
  };

  const saveStop = (event) => {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    const payload = { ...fields, local_time: fields.local_time || null };
    change.mutate(() => form.id == null
      ? createItineraryStop(trip.id, payload)
      : updateItineraryStop(trip.id, form.id, payload));
  };

  const moveStop = (day, stops, index, offset) => {
    const ids = stops.map(({ id }) => id);
    const nextIndex = index + offset;
    [ids[index], ids[nextIndex]] = [ids[nextIndex], ids[index]];
    change.mutate(() => reorderItineraryDay(trip.id, day, ids));
  };

  return (
    <section className="trip-plan" aria-labelledby="trip-plan-heading">
      <div className="trip-plan-heading">
        <h3 id="trip-plan-heading">Itinerary</h3>
        {canEdit && planQuery.isSuccess && !form && (
          <button type="button" className="btn btn-primary btn-sm" disabled={change.isPending} onClick={() => openEditor(null)}>
            <Plus size={15} aria-hidden="true" /> Add stop
          </button>
        )}
      </div>

      {planQuery.isPending && <p role="status">Loading itinerary…</p>}
      {planQuery.isError && (
        <div className="trip-plan-feedback">
          <p role="alert">{requestError(planQuery.error, 'Could not load the itinerary.')}</p>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => planQuery.refetch()}>Retry</button>
        </div>
      )}
      {change.isError && <p className="error-text" role="alert">{requestError(change.error, 'Could not save the change. Check the stop details and try again.')}</p>}
      {change.isPending && <p role="status">Saving itinerary…</p>}

      {canEdit && form && planQuery.isSuccess && (
        <form className="trip-plan-editor" aria-label={form.id ? 'Edit stop' : 'Add stop'} onSubmit={saveStop}>
          <fieldset disabled={change.isPending}>
            <legend>{form.id ? 'Edit stop' : 'New stop'}</legend>
            <label className="trip-plan-wide">
              Title
              <input name="title" defaultValue={form.title} required pattern={'.*\\S.*'} maxLength={200} autoFocus />
            </label>
            <label className="trip-plan-wide">Entry type<select name="kind" defaultValue={form.kind}>
              <option value="stop">Stop</option><option value="activity">Timed activity</option>
            </select></label>
            <label>
              Trip date
              <input name="stop_date" type="date" defaultValue={form.stop_date} min={trip.start_date} max={trip.end_date} required />
            </label>
            <label>
              Local time (optional)
              <input name="local_time" type="time" defaultValue={form.local_time} />
            </label>
            <label className="trip-plan-wide">
              Location (optional)
              <input name="location" defaultValue={form.location} maxLength={200} />
            </label>
            <label className="trip-plan-wide">
              Notes (optional)
              <textarea name="notes" defaultValue={form.notes} maxLength={2000} rows={3} />
            </label>
            <label className="trip-plan-wide">Route details (optional)<textarea name="route_details" defaultValue={form.route_details} maxLength={2000} rows={2} /></label>
            <div className="trip-plan-actions trip-plan-wide">
              <button type="submit" className="btn btn-primary btn-sm">Save stop</button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setForm(null); change.reset(); }}>Cancel</button>
            </div>
          </fieldset>
        </form>
      )}

      {planQuery.isSuccess && !days.size && !form && (
        <p className="trip-plan-empty">
          {canEdit ? 'No stops planned yet. Add a stop to start the itinerary.' : 'No stops have been planned for this trip yet.'}
        </p>
      )}

      {planQuery.isSuccess && [...days].sort(([left], [right]) => left.localeCompare(right)).map(([day, stops]) => (
        <section key={day} className="trip-plan-day" aria-labelledby={`plan-day-${day}`}>
          <div className="trip-plan-heading trip-plan-day-header">
            <div>
              <h4 id={`plan-day-${day}`}><time dateTime={day}>{dateFormat.format(new Date(`${day}T00:00:00Z`))}</time></h4>
              <p>{stops.length} {stops.length === 1 ? 'stop' : 'stops'}</p>
            </div>
            <div className="trip-plan-actions">
              {onSelectDay && stops.length > 0 && (
                <button type="button" className="btn btn-secondary btn-sm" aria-current={mappedDay === day ? 'date' : undefined}
                  aria-label={`Show ${dateFormat.format(new Date(`${day}T00:00:00Z`))} on planning map`} onClick={() => onSelectDay(day)}>
                  <MapPin size={15} aria-hidden="true" /> Map
                </button>
              )}
              {canEdit && !form && (
                <button type="button" className="btn btn-secondary btn-sm" disabled={change.isPending} onClick={() => openEditor(null, day)}>Add to day</button>
              )}
            </div>
          </div>
          {dayBookings.has(day) && (
            <ul className="trip-day-bookings">
              {dayBookings.get(day).map((booking) => <li key={booking.id}><TripBookingDetails booking={booking} /></li>)}
            </ul>
          )}
          {dayTransports.has(day) && (
            <ul className="trip-day-bookings">
              {dayTransports.get(day).map((record) => <li key={record.id}><TripTransportDetails record={record} /></li>)}
            </ul>
          )}
          <ol className="trip-plan-stops">
            {stops.map((stop, index) => (
              <li key={stop.id} id={`itinerary-stop-${stop.id}`} data-selected={selectedStopId === stop.id}>
                <div className="trip-plan-stop-details">
                  <strong>{stop.title}</strong>
                  {stop.kind === 'activity' && <span className="trip-plan-next-badge">Activity</span>}
                  {nextStopId === stop.id && <span className="trip-plan-next-badge">Next stop</span>}
                  {(stop.local_time || stop.location) && (
                    <p className="trip-plan-meta">
                      {stop.local_time && <time dateTime={stop.local_time}>{stop.local_time.slice(0, 5)}</time>}
                      {stop.location && <span>{stop.location}</span>}
                    </p>
                  )}
                  {stop.notes && <p className="trip-plan-notes">{stop.notes}</p>}
                  {stop.route_details && <p className="trip-plan-notes">Route · {stop.route_details}</p>}
                  {onSelectStop && (validateLatLngPair(stop.latitude, stop.longitude) ? (
                    <button type="button" className="btn btn-secondary btn-sm" aria-pressed={selectedStopId === stop.id}
                      aria-label={`Show ${stop.title} on planning map`} onClick={() => onSelectStop(stop)}>
                      <MapPin size={14} aria-hidden="true" /> Show on map
                    </button>
                  ) : <span className="trip-plan-unmapped">No map coordinates</span>)}
                  {attachedBookings.has(stop.id) && (
                    <ul className="trip-day-bookings linked">
                      {attachedBookings.get(stop.id).map((booking) => <li key={booking.id}><TripBookingDetails booking={booking} /></li>)}
                    </ul>
                  )}
                </div>
                {canEdit && !form && (confirmStopId === stop.id ? (
                  <div className="trip-plan-actions" role="group" aria-label={`Confirm deletion of ${stop.title}`}>
                    <button type="button" className="btn btn-secondary btn-sm trip-plan-delete" disabled={change.isPending} onClick={() => change.mutate(() => deleteItineraryStop(trip.id, stop.id))}>Delete stop</button>
                    <button type="button" className="btn btn-secondary btn-sm" disabled={change.isPending} onClick={() => { setConfirmStopId(null); change.reset(); }}>Cancel</button>
                  </div>
                ) : (
                  <div className="trip-plan-actions">
                    <button type="button" className="btn btn-secondary btn-sm" aria-label={`Move ${stop.title} up`} disabled={change.isPending || index === 0} onClick={() => moveStop(day, stops, index, -1)}><ArrowUp size={15} aria-hidden="true" /></button>
                    <button type="button" className="btn btn-secondary btn-sm" aria-label={`Move ${stop.title} down`} disabled={change.isPending || index === stops.length - 1} onClick={() => moveStop(day, stops, index, 1)}><ArrowDown size={15} aria-hidden="true" /></button>
                    <button type="button" className="btn btn-secondary btn-sm" aria-label={`Edit ${stop.title}`} disabled={change.isPending} onClick={() => openEditor(stop)}>Edit</button>
                    {nextStopId !== stop.id && validateLatLngPair(stop.latitude, stop.longitude) && (
                      <button type="button" className="btn btn-secondary btn-sm" disabled={change.isPending}
                        aria-label={`Make ${stop.title} the next stop`} onClick={() => change.mutate(() => designateNextStop(trip.id, stop.id))}>
                        Make next stop
                      </button>
                    )}
                    <button type="button" className="btn btn-secondary btn-sm" aria-label={`Delete ${stop.title}`} disabled={change.isPending} onClick={() => { change.reset(); setConfirmStopId(stop.id); }}>Delete</button>
                  </div>
                ))}
                {driveEstimates?.[stop.id] && (
                  <p className="trip-plan-drive-leg">To {stops[index + 1]?.title} · {driveEstimates[stop.id]}</p>
                )}
              </li>
            ))}
          </ol>
        </section>
      ))}
    </section>
  );
}
