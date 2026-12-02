import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createTransport,
  deleteTransport,
  getTransports,
  transportsQueryKey,
  updateTransport,
} from '../api/transports';
import {
  TRANSPORT_CATEGORIES,
  buildTransportPayload,
  extractApiErrorDetail,
  formatLocalDateTimeInput,
} from '../utils/tripRecords';
import TripTransportDetails from './TripTransportDetails';

const defaultZone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC';
const endpoints = [
  ['departure', 'Departure'],
  ['arrival', 'Arrival'],
];

export default function TripTransportPanel({ trip, userId, canEdit }) {
  const queryClient = useQueryClient();
  const queryKey = transportsQueryKey(trip.id, userId);
  const [editor, setEditor] = useState(null);
  const [confirmId, setConfirmId] = useState(null);

  const records = useQuery({
    queryKey,
    staleTime: 0,
    queryFn: ({ signal }) => getTransports(trip.id, { signal }).then(({ data }) => data),
  });

  const change = useMutation({
    mutationFn: (request) => request(),
    networkMode: 'always',
    onSuccess: () => {
      setEditor(null);
      setConfirmId(null);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });

  const openEditor = (entry) => {
    change.reset();
    setEditor(entry);
    setConfirmId(null);
  };

  const save = (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    const payload = buildTransportPayload(values);
    change.mutate(() =>
      editor.id ? updateTransport(trip.id, editor.id, payload) : createTransport(trip.id, payload)
    );
  };

  return (
    <section className="trip-plan" aria-labelledby="transport-heading">
      <div className="trip-plan-heading">
        <h2 id="transport-heading">Transport</h2>
        {canEdit && records.isSuccess && !editor && (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => openEditor({})}
          >
            Add transport
          </button>
        )}
      </div>

      {records.isPending && <p role="status">Loading transport…</p>}
      {records.isError && (
        <p role="alert">
          Could not load transport.{' '}
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => records.refetch()}>
            Retry
          </button>
        </p>
      )}
      {change.isError && (
        <p role="alert" className="error-text">
          {extractApiErrorDetail(change.error, 'Could not save transport.')}
        </p>
      )}
      {change.isPending && <p role="status">Saving transport…</p>}

      {editor && canEdit && (
        <form
          key={editor.id ?? 'new'}
          className="trip-plan-editor"
          aria-label={editor.id ? 'Edit transport' : 'Add transport'}
          onSubmit={save}
        >
          <fieldset disabled={change.isPending}>
            <label>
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
              Type
              <select name="category" defaultValue={editor.category ?? 'flight'}>
                {Object.entries(TRANSPORT_CATEGORIES).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            {endpoints.map(([key, label]) => (
              <React.Fragment key={key}>
                <label className="trip-plan-wide">
                  {label} place (optional)
                  <input
                    name={`${key}_place`}
                    defaultValue={editor[`${key}_place`] ?? ''}
                    maxLength={200}
                  />
                </label>
                <label>
                  {label} local date and time
                  <input
                    name={key}
                    type="datetime-local"
                    defaultValue={formatLocalDateTimeInput(editor[key])}
                    required
                  />
                </label>
                <label>
                  {label} time zone
                  <input
                    name={`${key}_zone`}
                    defaultValue={editor[`${key}_zone`] ?? defaultZone}
                    list="trip-transport-time-zones"
                    maxLength={100}
                    required
                  />
                </label>
              </React.Fragment>
            ))}
            <datalist id="trip-transport-time-zones">
              {['UTC', ...(Intl.supportedValuesOf?.('timeZone') ?? ['Asia/Kolkata'])].map((zone) => (
                <option key={zone} value={zone} />
              ))}
            </datalist>
            <div className="trip-plan-actions trip-plan-wide">
              <button type="submit" className="btn btn-primary btn-sm">
                Save transport
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => openEditor(null)}
              >
                Cancel
              </button>
            </div>
          </fieldset>
        </form>
      )}

      {records.isSuccess && !records.data.length && !editor && (
        <p className="trip-plan-empty">No transport recorded yet.</p>
      )}

      {records.isSuccess && records.data.length > 0 && (
        <ul className="saved-places-list">
          {records.data.map((record) => (
            <li key={record.id}>
              <TripTransportDetails record={record} />
              {canEdit && !editor && (
                <div className="trip-plan-actions">
                  {confirmId === record.id ? (
                    <>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm trip-plan-delete"
                        disabled={change.isPending}
                        onClick={() => change.mutate(() => deleteTransport(trip.id, record.id))}
                      >
                        Confirm deletion
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={change.isPending}
                        onClick={() => setConfirmId(null)}
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        aria-label={`Edit ${record.title}`}
                        disabled={change.isPending}
                        onClick={() => openEditor(record)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        aria-label={`Delete ${record.title}`}
                        disabled={change.isPending}
                        onClick={() => setConfirmId(record.id)}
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
