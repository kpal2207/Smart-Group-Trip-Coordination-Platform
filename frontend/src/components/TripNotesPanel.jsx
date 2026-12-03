import React, { useState } from 'react';
import { FileText, Link2, Plus, Trash2, X } from 'lucide-react';
import { requestErrorText, safeHostname, splitPosts } from '../utils/collaboration';

/** Notes column: posts with text. A note's optional link shows as a chip. */
export default function TripNotesPanel({ notes, addPost, removePost, canWrite, canDelete }) {
  const [editing, setEditing] = useState(false);
  const [confirmId, setConfirmId] = useState(null);
  const items = notes.isSuccess ? splitPosts(notes.data).notes : [];

  const save = (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    addPost.mutate({
      title: String(form.get('title')).trim(),
      body: String(form.get('body')).trim() || null,
      url: String(form.get('url') || '').trim() || null,
    }, { onSuccess: () => setEditing(false) });
  };

  return (
    <section className="collab-card collab-card--notes" aria-labelledby="trip-notes-heading">
      <header className="collab-card__header">
        <h2 id="trip-notes-heading"><FileText size={16} aria-hidden="true" /> Notes
          {notes.isSuccess && <span className="collab-count">{items.length}</span>}
        </h2>
        {canWrite && !editing && (
          <button type="button" className="btn btn-secondary btn-sm collab-pill-btn" onClick={() => { addPost.reset(); setEditing(true); }}>
            <Plus size={14} aria-hidden="true" /> New note
          </button>
        )}
      </header>
      <div className="collab-card__body">
        {editing && (
          <form className="collab-form" aria-label="New note" onSubmit={save}>
            <fieldset disabled={addPost.isPending}>
              <input className="input" name="title" maxLength={200} required pattern={'.*\\S.*'} placeholder="Title" aria-label="Note title" autoFocus />
              <textarea className="input" name="body" rows={4} maxLength={3000} required placeholder="Write a note for the group…" aria-label="Note" />
              <input className="input" name="url" type="url" maxLength={2083} placeholder="Link (optional)" aria-label="Link (optional)" />
              {addPost.isError && <p className="error-text" role="alert">{requestErrorText(addPost.error, 'Could not save the note.')}</p>}
              <div className="collab-form__actions">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary btn-sm">{addPost.isPending ? 'Saving…' : 'Share note'}</button>
              </div>
            </fieldset>
          </form>
        )}
        {notes.isPending && <div className="collab-note-grid" aria-label="Loading notes" role="status"><span className="skeleton collab-skeleton" /><span className="skeleton collab-skeleton" /></div>}
        {notes.isError && (
          <div className="collab-empty" role="alert">
            <p>Notes couldn’t be loaded.</p>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => notes.refetch()}>Retry</button>
          </div>
        )}
        {notes.isSuccess && items.length === 0 && !editing && (
          <div className="collab-empty"><FileText size={22} aria-hidden="true" /><p>No notes yet. Share packing tips, plans or reminders.</p></div>
        )}
        {items.length > 0 && (
          <div className="collab-note-grid stagger">
            {items.map((note) => (
              <article key={note.id} className="collab-note">
                <header>
                  <h3>{note.title}</h3>
                  {canDelete(note) && (confirmId === note.id ? (
                    <span className="collab-confirm">
                      <button type="button" className="btn btn-danger btn-sm" disabled={removePost.isPending}
                        onClick={() => removePost.mutate(note.id, { onSuccess: () => setConfirmId(null) })}>Delete</button>
                      <button type="button" className="btn btn-ghost btn-icon btn-sm" aria-label="Keep note" onClick={() => setConfirmId(null)}>
                        <X size={14} aria-hidden="true" />
                      </button>
                    </span>
                  ) : (
                    <button type="button" className="collab-icon-btn" aria-label={`Delete ${note.title}`} onClick={() => setConfirmId(note.id)}>
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  ))}
                </header>
                <p className="collab-note__body">{note.body}</p>
                <footer>
                  <span className="collab-note__author">{note.author ?? 'Former member'}</span>
                  {note.url && (
                    <a className="collab-chip" href={note.url} target="_blank" rel="noreferrer noopener">
                      <Link2 size={12} aria-hidden="true" /> {safeHostname(note.url)}
                    </a>
                  )}
                </footer>
              </article>
            ))}
          </div>
        )}
        {removePost.isError && <p className="error-text" role="alert">{requestErrorText(removePost.error, 'Could not delete.')}</p>}
      </div>
    </section>
  );
}
