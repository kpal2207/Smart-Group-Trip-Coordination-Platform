import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../api/auth';
import { downloadTripFile, getTripFiles, uploadTripFile } from '../api/tripFiles';
import { buildJournalPayload, indexJournalPhotos } from '../utils/tripFiles';
import '../styles/trip-files-journal.css';

export default function TripJournalPanel({ trip, userId, canEdit }) {
  const client = useQueryClient();
  const path = `/trips/${trip.id}/journal`;
  const queryKey = ['trip-journal', trip.id, userId];
  const filesKey = ['trip-files', trip.id, userId];
  const [editor, setEditor] = useState(null);
  const [deleteId, setDeleteId] = useState(null);
  const [selectedPhoto, setSelectedPhoto] = useState(null);
  const entries = useQuery({ queryKey, queryFn: ({ signal }) => api.get(path, { signal }).then(({ data }) => data), staleTime: 0 });
  const files = useQuery({ queryKey: filesKey, queryFn: ({ signal }) => getTripFiles(trip.id, { signal }).then(({ data }) => data) });
  const photos = indexJournalPhotos(files.data);
  const change = useMutation({
    mutationFn: (request) => request(), networkMode: 'always',
    onSuccess: () => { setEditor(null); setDeleteId(null); }, onSettled: () => client.invalidateQueries({ queryKey }),
  });
  const upload = useMutation({
    mutationFn: (photo) => uploadTripFile(trip.id, photo, true), networkMode: 'always',
    onSuccess: () => client.invalidateQueries({ queryKey: filesKey }),
  });
  const photo = useQuery({
    queryKey: ['trip-journal-photo', trip.id, userId, selectedPhoto], enabled: selectedPhoto != null,
    queryFn: () => downloadTripFile(trip.id, selectedPhoto).then(({ data }) => data),
  });
  const [photoUrl, setPhotoUrl] = useState(null);
  useEffect(() => {
    if (!photo.data) { setPhotoUrl(null); return undefined; }
    const url = URL.createObjectURL(photo.data);
    setPhotoUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [photo.data]);
  const save = (event) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const payload = buildJournalPayload({
      title: fields.get('title'),
      notes: fields.get('notes'),
      entryDate: fields.get('entry_date'),
      photoIds: fields.getAll('photos'),
    });
    change.mutate(() => editor.id ? api.put(`${path}/${editor.id}`, payload) : api.post(path, payload));
  };

  return <section className="trip-plan trip-planner-schedule" aria-labelledby="trip-journal-heading">
    <div className="trip-plan-heading"><h2 id="trip-journal-heading">Journal</h2>
      {canEdit && !editor && <button type="button" className="btn btn-primary btn-sm" onClick={() => setEditor({})}>Add entry</button>}
    </div>
    {entries.isPending && <p role="status">Loading journal…</p>}
    {entries.isError && <p role="alert">Could not read the journal. <button type="button" onClick={() => entries.refetch()}>Retry</button></p>}
    {entries.isSuccess && !entries.data.length && !editor && <p className="trip-plan-empty">No journal entries yet.</p>}
    {change.isError && <p role="alert">Could not save the journal entry. Check the date, notes, and photo selection.</p>}
    {upload.isError && <p role="alert">{typeof upload.error?.response?.data?.detail === 'string'
      ? upload.error.response.data.detail : 'Could not upload the photo. Choose a JPEG, PNG, or WebP up to 5 MiB.'}</p>}
    {canEdit && <form className="trip-plan-actions" aria-label="Upload a journal photo" onSubmit={(event) => {
      event.preventDefault();
      upload.mutate(new FormData(event.currentTarget).get('photo'));
    }}>
      <label>Upload photo <input name="photo" type="file" accept=".jpg,.jpeg,.png,.webp" required /></label>
      <button type="submit" className="btn btn-secondary btn-sm" disabled={upload.isPending}>Upload</button>
      <small>Up to 25 journal photos, 5 MiB each.</small>
    </form>}
    {canEdit && editor && <form className="trip-plan-editor" aria-label="Edit journal entry" onSubmit={save}>
      <fieldset disabled={change.isPending}>
        <label>Trip date<input name="entry_date" type="date" defaultValue={editor.entry_date ?? trip.start_date} min={trip.start_date} max={trip.end_date} required /></label>
        <label>Title<input name="title" defaultValue={editor.title} maxLength={200} required /></label>
        <label className="trip-plan-wide">Notes<textarea name="notes" defaultValue={editor.notes} rows={5} maxLength={5000} required /></label>
        {photos.size > 0 && <label className="trip-plan-wide">Photos (select up to 8)<select name="photos" multiple defaultValue={(editor.photo_ids ?? []).map(String)}>
          {[...photos.values()].map((file) => <option key={file.id} value={file.id}>{file.filename}</option>)}
        </select></label>}
        <div className="trip-plan-actions trip-plan-wide">
          <button type="submit" className="btn btn-primary btn-sm">Save entry</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditor(null)}>Cancel</button>
        </div>
      </fieldset>
    </form>}
    {entries.isSuccess && entries.data.map((entry) => <article key={entry.id} className="trip-plan-day">
      <time dateTime={entry.entry_date}>{entry.entry_date}</time><h3>{entry.title}</h3><p className="trip-plan-notes">{entry.notes}</p>
      <div className="trip-plan-actions">{entry.photo_ids.map((id) => photos.has(id) && <button type="button" key={id}
        className="btn btn-secondary btn-sm" onClick={() => setSelectedPhoto(id)}>{photos.get(id).filename}</button>)}</div>
      {canEdit && !editor && <div className="trip-plan-actions">
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditor(entry)}>Edit entry</button>
        {deleteId === entry.id ? <><button type="button" className="btn btn-secondary btn-sm trip-plan-delete" disabled={change.isPending} onClick={() => change.mutate(() => api.delete(`${path}/${entry.id}`))}>Confirm deletion</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDeleteId(null)}>Cancel</button></> :
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDeleteId(entry.id)}>Delete entry</button>}
      </div>}
    </article>)}
    {selectedPhoto != null && <div className="trip-plan-day">
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSelectedPhoto(null)}>Close photo</button>
      {photo.isPending && <p role="status">Loading photo…</p>}
      {photo.isError && <p role="alert">Could not load photo.</p>}
      {photoUrl && <img className="trip-journal-photo" src={photoUrl} alt={photos.get(selectedPhoto)?.filename ?? 'Journal photo'} />}
    </div>}
  </section>;
}
