import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { bookingsQueryKey, getBookings } from '../api/bookings';
import { deleteTripFile, downloadTripFile, getTripFileLink, getTripFiles, uploadTripFile } from '../api/tripFiles';
import { downloadBlob } from '../utils/downloadBlob';
import { downloadTripFileWithBestRoute } from '../utils/tripFileDownload';

const MAX_FILE_BYTES = 5 * 1024 * 1024;

function openSignedLink(url) {
  // The signed URL answers with Content-Disposition: attachment, so this downloads in place.
  const link = document.createElement('a');
  link.href = url;
  link.rel = 'noopener noreferrer';
  link.click();
}

export default function TripFilesPanel({ trip, userId, canWrite, isHost }) {
  const queryClient = useQueryClient();
  const queryKey = ['trip-files', trip.id, userId];
  const [formKey, setFormKey] = useState(0);
  const [validationError, setValidationError] = useState('');
  const [deleteId, setDeleteId] = useState(null);
  const files = useQuery({
    queryKey, staleTime: 0, queryFn: ({ signal }) => getTripFiles(trip.id, { signal }).then(({ data }) => data),
  });
  const bookings = useQuery({
    queryKey: bookingsQueryKey(trip.id, userId), staleTime: 0,
    queryFn: ({ signal }) => getBookings(trip.id, { signal }).then(({ data }) => data),
  });
  const bookingTitles = new Map((bookings.data ?? []).map(({ id, title }) => [id, title]));
  const change = useMutation({
    networkMode: 'always', mutationFn: (request) => request(),
    onSuccess: () => { setFormKey((previous) => previous + 1); setDeleteId(null); },
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });
  const download = useMutation({
    networkMode: 'always',
    mutationFn: (file) => downloadTripFileWithBestRoute({
      getLink: () => getTripFileLink(trip.id, file.id),
      downloadThroughApi: () => downloadTripFile(trip.id, file.id),
      openLink: openSignedLink,
      saveBlob: downloadBlob,
      supabaseUrl: import.meta.env.VITE_SUPABASE_URL,
      filename: file.filename,
    }),
  });

  const upload = (event) => {
    event.preventDefault();
    setValidationError('');
    const values = new FormData(event.currentTarget);
    const file = values.get('document');
    if (!file?.size || file.size > MAX_FILE_BYTES) {
      setValidationError('Choose a file between 1 byte and 5 MiB.');
      return;
    }
    change.mutate(() => uploadTripFile(trip.id, file, values.get('booking')));
  };

  return (
    <section className="trip-planner-schedule trip-plan" aria-labelledby="trip-files-heading">
      <h2 id="trip-files-heading">Files</h2>
      {canWrite && (
        <form key={formKey} className="trip-plan-editor" aria-label="Upload trip file" onSubmit={upload}>
          <fieldset disabled={change.isPending}>
            <label className="trip-plan-wide">
              Document
              <input name="document" type="file" accept=".pdf,.txt,.jpg,.jpeg,.png,.webp" required />
              <small>PDF, text, JPEG, PNG, or WebP. Up to 5 MiB per file and 25 files per trip.</small>
            </label>
            <label className="trip-plan-wide">Attach to booking (optional)
              <select name="booking">
                <option value="">Trip only</option>
                {(bookings.data ?? []).map((booking) => <option key={booking.id} value={booking.id}>{booking.title}</option>)}
              </select>
            </label>
            <div className="trip-plan-wide"><button type="submit" className="btn btn-primary btn-sm">Upload file</button></div>
          </fieldset>
        </form>
      )}
      {files.isPending && <p role="status">Loading files…</p>}
      {change.isPending && <p role="status">Saving changes…</p>}
      {files.isError && <p role="alert">Could not load files. <button type="button" className="btn btn-secondary btn-sm" onClick={() => files.refetch()}>Retry</button></p>}
      {validationError && <p role="alert" className="error-text">{validationError}</p>}
      {change.isError && <p role="alert" className="error-text">{change.error?.response?.data?.detail ?? 'Could not save the file change.'}</p>}
      {download.isError && <p role="alert" className="error-text">Could not download the file. Check your access and try again.</p>}
      {files.isSuccess && !files.data.length && <p className="trip-plan-empty">No trip files yet.</p>}
      {files.isSuccess && files.data.length > 0 && <ul className="saved-places-list">
        {files.data.map((file) => <li key={file.id}>
          <strong>{file.filename}</strong>
          <p>{Math.max(1, Math.round(file.size_bytes / 1024))} KiB · {bookingTitles.get(file.booking_id) ?? 'Trip document'}</p>
          <div className="trip-plan-actions">
            <button type="button" className="btn btn-secondary btn-sm" aria-label={`Download ${file.filename}`}
              disabled={download.isPending} onClick={() => download.mutate(file)}>Download</button>
            {canWrite && (isHost || Number(file.uploaded_by) === Number(userId)) && (deleteId === file.id ? (
              <>
                <button type="button" className="btn btn-secondary btn-sm trip-plan-delete" disabled={change.isPending}
                  onClick={() => change.mutate(() => deleteTripFile(trip.id, file.id))}>Confirm deletion</button>
                <button type="button" className="btn btn-secondary btn-sm" disabled={change.isPending} onClick={() => setDeleteId(null)}>Cancel</button>
              </>
            ) : <button type="button" className="btn btn-secondary btn-sm" aria-label={`Delete ${file.filename}`}
              disabled={change.isPending} onClick={() => setDeleteId(file.id)}>Delete</button>)}
          </div>
        </li>)}
      </ul>}
    </section>
  );
}
