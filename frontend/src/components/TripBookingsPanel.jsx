import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  bookingsQueryKey,
  createBooking,
  deleteBooking,
  getBookings,
  updateBooking,
} from '../api/bookings';
import {
  buildBookingPayload,
  extractApiErrorDetail,
  formatLocalTimeShort,
} from '../utils/tripRecords';
import TripBookingDetails from './TripBookingDetails';

export default function TripBookingsPanel({ trip, userId, canEdit }) {
  const queryClient = useQueryClient();
  const queryKey = bookingsQueryKey(trip.id, userId);
  const [editor, setEditor] = useState(null);
  const [confirmation, setConfirmation] = useState(null);

  const bookings = useQuery({
    queryKey,
    staleTime: 0,
    queryFn: ({ signal }) => getBookings(trip.id, { signal }).then(({ data }) => data),
  });

  const change = useMutation({
    mutationFn: (request) => request(),
    networkMode: 'always',
    onSuccess: () => {
      setEditor(null);
      setConfirmation(null);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });

  const startEditor = (booking) => {
    change.reset();
    setConfirmation(null);
    setEditor(booking);
  };

  const save = (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    const payload = buildBookingPayload(values);
    change.mutate(() =>
      editor.id ? updateBooking(trip.id, editor.id, payload) : createBooking(trip.id, payload)
    );
  };

  return (
    <section className="trip-plan" aria-labelledby="trip-bookings-heading">
      <div className="trip-plan-heading">
        <h2 id="trip-bookings-heading">Bookings</h2>
        {canEdit && bookings.isSuccess && !editor && (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => startEditor({})}
          >
            Add booking
          </button>
        )}
      </div>

      {bookings.isPending && <p role="status">Loading bookings…</p>}
      {bookings.isError && (
        <p role="alert">
          Could not load bookings.{' '}
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => bookings.refetch()}>
            Retry
          </button>
        </p>
      )}
      {change.isPending && <p role="status">Saving booking…</p>}
      {change.isError && (
        <p className="error-text" role="alert">
          {extractApiErrorDetail(change.error, 'Could not save the booking. Check the dates and try again.')}
        </p>
      )}

      {editor && canEdit && (
        <form
          key={editor.id ?? 'new'}
          className="trip-plan-editor"
          aria-label={editor.id ? 'Edit booking' : 'Add booking'}
          onSubmit={save}
        >
          <fieldset disabled={change.isPending}>
            <label className="trip-plan-wide">
              Title
              <input
                name="title"
                defaultValue={editor.title ?? ''}
                maxLength={200}
                required
                pattern={'.*\\S.*'}
                autoFocus
              />
            </label>
            <label>
              Category
              <select name="category" defaultValue={editor.category ?? 'lodging'}>
                <option value="lodging">Lodging</option>
                <option value="parking">Parking</option>
                <option value="activity">Activity</option>
              </select>
            </label>
            <label>
              Status
              <select name="status" defaultValue={editor.status ?? 'planned'}>
                <option value="planned">Planned</option>
                <option value="confirmed">Confirmed</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </label>
            <label>
              Start date
              <input
                name="start_date"
                type="date"
                min={trip.start_date}
                max={trip.end_date}
                defaultValue={editor.start_date ?? trip.start_date}
                required
              />
            </label>
            <label>
              End date (optional)
              <input
                name="end_date"
                type="date"
                min={trip.start_date}
                max={trip.end_date}
                defaultValue={editor.end_date ?? ''}
              />
            </label>
            <label>
              Local time (optional)
              <input
                name="local_time"
                type="time"
                defaultValue={formatLocalTimeShort(editor.local_time)}
              />
            </label>
            <label>
              Confirmation (optional)
              <input name="confirmation" maxLength={100} defaultValue={editor.confirmation ?? ''} />
            </label>
            <div className="trip-plan-actions trip-plan-wide">
              <button type="submit" className="btn btn-primary btn-sm">
                Save booking
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => startEditor(null)}
              >
                Cancel
              </button>
            </div>
          </fieldset>
        </form>
      )}

      {bookings.isSuccess && bookings.data.length === 0 && !editor && (
        <p className="trip-plan-empty">No bookings yet.</p>
      )}

      {bookings.isSuccess && bookings.data.length > 0 && (
        <ul className="saved-places-list">
          {bookings.data.map((booking) => (
            <li key={booking.id}>
              <TripBookingDetails booking={booking} showDate />
              {canEdit && !editor && (
                <div className="trip-plan-actions">
                  {confirmation === booking.id ? (
                    <>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm trip-plan-delete"
                        disabled={change.isPending}
                        onClick={() => change.mutate(() => deleteBooking(trip.id, booking.id))}
                      >
                        Confirm deletion
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={change.isPending}
                        onClick={() => setConfirmation(null)}
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        aria-label={`Edit ${booking.title}`}
                        disabled={change.isPending}
                        onClick={() => startEditor(booking)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        aria-label={`Delete ${booking.title}`}
                        disabled={change.isPending}
                        onClick={() => {
                          change.reset();
                          setConfirmation(booking.id);
                        }}
                      >
                        Delete
                      </button>
                    </>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
