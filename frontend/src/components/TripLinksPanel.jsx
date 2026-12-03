import React, { useState } from 'react';
import { ExternalLink, Link2, Plus, Trash2, X } from 'lucide-react';
import { requestErrorText, safeHostname, splitPosts } from '../utils/collaboration';

/** Links column: every shared post that carries a URL. */
export default function TripLinksPanel({ notes, addPost, removePost, canWrite, canDelete }) {
  const [adding, setAdding] = useState(false);
  const [confirmId, setConfirmId] = useState(null);
  const links = notes.isSuccess ? splitPosts(notes.data).links : [];

  const save = (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const url = String(form.get('url')).trim();
    const title = String(form.get('title')).trim() || safeHostname(url) || 'Link';
    addPost.mutate({ title: title.slice(0, 200), body: null, url }, { onSuccess: () => setAdding(false) });
  };

  return (
    <section className="collab-card collab-card--links" aria-labelledby="trip-links-heading">
      <header className="collab-card__header">
        <h2 id="trip-links-heading"><Link2 size={16} aria-hidden="true" /> Links
          {notes.isSuccess && <span className="collab-count">{links.length}</span>}
        </h2>
        {canWrite && !adding && (
          <button type="button" className="btn btn-secondary btn-sm collab-pill-btn" onClick={() => { addPost.reset(); setAdding(true); }}>
            <Plus size={14} aria-hidden="true" /> Add link
          </button>
        )}
      </header>
      <div className="collab-card__body">
        {adding && (
          <form className="collab-form" aria-label="Add link" onSubmit={save}>
            <fieldset disabled={addPost.isPending}>
              <input className="input" name="url" type="url" required maxLength={2083} placeholder="https://…" aria-label="Link URL" autoFocus />
              <input className="input" name="title" maxLength={200} placeholder="Title (optional)" aria-label="Link title" />
              {addPost.isError && <p className="error-text" role="alert">{requestErrorText(addPost.error, 'Could not save the link.')}</p>}
              <div className="collab-form__actions">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAdding(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary btn-sm">{addPost.isPending ? 'Saving…' : 'Add link'}</button>
              </div>
            </fieldset>
          </form>
        )}
        {notes.isPending && <div role="status" aria-label="Loading links"><span className="skeleton collab-skeleton collab-skeleton--row" /></div>}
        {notes.isError && (
          <div className="collab-empty" role="alert">
            <p>Links couldn’t be loaded.</p>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => notes.refetch()}>Retry</button>
          </div>
        )}
        {notes.isSuccess && links.length === 0 && !adding && (
          <div className="collab-empty"><Link2 size={22} aria-hidden="true" /><p>No links yet. Add bookings, road conditions or weather pages.</p></div>
        )}
        {links.length > 0 && (
          <ul className="collab-link-list stagger">
            {links.map((link) => (
              <li key={link.id} className="collab-link">
                <span className="collab-link__icon" aria-hidden="true"><Link2 size={15} /></span>
                <a href={link.url} target="_blank" rel="noreferrer noopener" className="collab-link__main">
                  <strong>{link.title}</strong>
                  <span>{safeHostname(link.url)}</span>
                </a>
                <a href={link.url} target="_blank" rel="noreferrer noopener" className="collab-icon-btn" aria-label={`Open ${link.title} in a new tab`}>
                  <ExternalLink size={14} aria-hidden="true" />
                </a>
                {canDelete(link) && (confirmId === link.id ? (
                  <span className="collab-confirm">
                    <button type="button" className="btn btn-danger btn-sm" disabled={removePost.isPending}
                      onClick={() => removePost.mutate(link.id, { onSuccess: () => setConfirmId(null) })}>
                      {link.body ? 'Delete note' : 'Delete'}
                    </button>
                    <button type="button" className="btn btn-ghost btn-icon btn-sm" aria-label="Keep link" onClick={() => setConfirmId(null)}>
                      <X size={14} aria-hidden="true" />
                    </button>
                  </span>
                ) : (
                  <button type="button" className="collab-icon-btn" aria-label={`Delete ${link.title}`} onClick={() => setConfirmId(link.id)}>
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                ))}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
