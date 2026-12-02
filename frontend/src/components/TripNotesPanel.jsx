import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { addTripNote, deleteTripNote, getTripNotes } from '../api/collaboration';

export default function TripNotesPanel({ tripId, userId, isHost, canWrite }) {
  const queryClient = useQueryClient();
  const queryKey = ['trip-notes', tripId, userId];
  const [editor, setEditor] = useState(false);
  const [deleteId, setDeleteId] = useState(null);
  const notes = useQuery({
    queryKey, staleTime: 0, refetchInterval: 60_000, // server change signals refresh notes sooner
    queryFn: ({ signal }) => getTripNotes(tripId, { signal }).then(({ data }) => data),
  });
  const change = useMutation({
    mutationFn: (request) => request(), networkMode: 'always',
    onSuccess: () => { setEditor(false); setDeleteId(null); },
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });
  const save = (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    change.mutate(() => addTripNote(tripId, {
      title: form.get('title'), body: form.get('body').trim() || null, url: form.get('url').trim() || null,
    }));
  };
  const error = change.error?.response?.data?.detail;

  return (
    <section className="trip-plan" aria-labelledby="trip-notes-heading">
      <div className="trip-plan-heading">
        <h2 id="trip-notes-heading">Shared notes and links</h2>
        {canWrite && !editor && <button type="button" className="btn btn-primary btn-sm" onClick={() => setEditor(true)}>Share a note</button>}
      </div>
      {notes.isPending && <p role="status">Loading notes…</p>}
      {notes.isError && <p role="alert">Could not load notes. <button type="button" className="btn btn-secondary btn-sm" onClick={() => notes.refetch()}>Retry</button></p>}
      {change.isError && <p role="alert" className="error-text">{typeof error === 'string' ? error : error?.[0]?.msg ?? 'Could not save note.'}</p>}
      {canWrite && editor && <form className="trip-plan-editor" aria-label="Share a note" onSubmit={save}>
        <fieldset disabled={change.isPending}>
          <label className="trip-plan-wide">Title<input name="title" maxLength={200} required pattern={'.*\\S.*'} /></label>
          <label className="trip-plan-wide">Note<textarea name="body" rows={4} maxLength={3000} /></label>
          <label className="trip-plan-wide">Link<input name="url" type="url" maxLength={2083} /></label>
          <div className="trip-plan-actions trip-plan-wide">
            <button type="submit" className="btn btn-primary btn-sm">Share note</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setEditor(false); change.reset(); }}>Cancel</button>
          </div>
        </fieldset>
      </form>}
      {notes.isSuccess && !notes.data.length && !editor && <p className="trip-plan-empty">No shared notes yet.</p>}
      {notes.isSuccess && notes.data.map((note) => <article key={note.id} className="trip-plan-day">
        <h3>{note.title}</h3>
        <small>{note.author ?? 'Former member'}</small>
        {note.body && <p className="trip-plan-notes">{note.body}</p>}
        {note.url && <p><a href={note.url} target="_blank" rel="noreferrer">Open link</a> · {new URL(note.url).hostname}</p>}
        {canWrite && (isHost || Number(note.author_id) === Number(userId)) && (deleteId === note.id ? (
          <div className="trip-plan-actions">
            <button type="button" className="btn btn-secondary btn-sm trip-plan-delete" disabled={change.isPending}
              onClick={() => change.mutate(() => deleteTripNote(tripId, note.id))}>Confirm deletion</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDeleteId(null)}>Cancel</button>
          </div>
        ) : <button type="button" className="btn btn-secondary btn-sm" aria-label={`Delete ${note.title}`} disabled={change.isPending}
          onClick={() => setDeleteId(note.id)}>Delete</button>)}
      </article>)}
    </section>
  );
}
