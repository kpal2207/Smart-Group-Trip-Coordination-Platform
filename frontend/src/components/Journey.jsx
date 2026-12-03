import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { downloadTripFile, getTripFiles } from '../api/tripFiles';
import { indexJournalPhotos } from '../utils/tripFiles';
import { BookOpen, Plus } from 'lucide-react';
import DestinationArt from './ui/DestinationArt';

function JourneyCover({ tripId, userId, trip }) {
  const files = useQuery({
    queryKey: ['trip-files', tripId, userId],
    queryFn: ({ signal }) => getTripFiles(tripId, { signal }).then(({ data }) => data),
  });
  const [photoId] = indexJournalPhotos(files.data).keys();
  const photo = useQuery({
    queryKey: ['trip-journal-photo', tripId, userId, photoId], enabled: photoId != null,
    queryFn: () => downloadTripFile(tripId, photoId).then(({ data }) => data),
  });
  const [url, setUrl] = useState(null);
  useEffect(() => {
    if (!photo.data) {
      setUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(photo.data);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [photo.data]);
  if (url) {
    return <img className="journey-cover" src={url} alt="" loading="lazy" />;
  }
  if (!trip) return null;
  return (
    <DestinationArt
      destination={trip.destination}
      title={trip.title}
      lat={trip.meeting_point_lat}
      lng={trip.meeting_point_lng}
      coverUrl={trip.cover_photo_url || trip.cover_image_url}
      className="journey-cover"
      loading="lazy"
      sizes="(max-width: 760px) 100vw, 360px"
    />
  );
}

function JourneyEditor({ record, trips, tripsReady, save, close, busy }) {
  const data = record?.data;
  const [entries, setEntries] = useState(data?.entries ?? []);
  const linksUnavailable = Boolean(data?.trip_ids.length) && !tripsReady;
  const editEntry = (index, field, value) =>
    setEntries((current) => current.map((entry, i) => i === index ? { ...entry, [field]: value } : entry));
  return <form className="travel-panel travel-form journey-editor" onSubmit={(event) => {
    event.preventDefault();
    if (busy || linksUnavailable) return;
    const fields = new FormData(event.currentTarget);
    save(record?.id, {
      kind: 'journey', title: fields.get('title'), summary: fields.get('summary'), status: fields.get('status'),
      trip_ids: fields.getAll('trip_ids').map(Number), entries: [...entries].sort((a, b) => a.date.localeCompare(b.date)),
    });
  }}>
    <h2>{record ? 'Edit journey' : 'New journey'}</h2>
    <label>Title<input name="title" defaultValue={data?.title} maxLength={120} required /></label>
    <label>Summary<textarea name="summary" defaultValue={data?.summary} maxLength={300} rows={2} /></label>
    <label>Status<select name="status" defaultValue={data?.status}>
      <option value="draft">Draft</option><option value="complete">Completed</option>
    </select></label>
    {linksUnavailable && <p role="status">Your linked trips must load before you can save this journey.</p>}
    {tripsReady && trips.length > 0 && <fieldset className="journey-trip-options">
      <legend>Linked trips</legend>
      {trips.map((trip) => <label key={trip.id}>
        <input type="checkbox" name="trip_ids" value={trip.id} defaultChecked={data?.trip_ids.includes(trip.id)} />
        {trip.title}
      </label>)}
    </fieldset>}
    {entries.map((entry, index) => <fieldset className="travel-form journey-entry" key={index}>
      <legend>Entry {index + 1}</legend>
      <label>Date<input type="date" value={entry.date} onChange={(event) => editEntry(index, 'date', event.target.value)} required /></label>
      <label>Entry title<input value={entry.title} maxLength={120} onChange={(event) => editEntry(index, 'title', event.target.value)} required /></label>
      <label>Story<textarea value={entry.story} rows={4} maxLength={4000} onChange={(event) => editEntry(index, 'story', event.target.value)} /></label>
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEntries((current) => current.filter((_, i) => i !== index))}>Remove entry</button>
    </fieldset>)}
    <div className="travel-actions">
      <button type="button" className="btn btn-secondary" disabled={entries.length >= 100}
        onClick={() => setEntries((current) => [...current, { title: '', date: '', story: '' }])}>Add entry</button>
      <button className="btn btn-primary" disabled={busy || linksUnavailable}>Save journey</button>
      <button type="button" className="btn btn-secondary" onClick={close}>Cancel</button>
    </div>
  </form>;
}

export default function Journey({ records, trips, tripsReady, userId, save, remove, busy }) {
  const [editing, setEditing] = useState(null);
  const journeys = records.filter(({ data }) => data.kind === 'journey');
  const knownTrips = new Map(trips.map((trip) => [trip.id, trip]));
  return <section aria-label="Your journeys">
    <div className="travel-section-heading">
      <h2>Your journeys</h2>
      <button className="btn btn-primary" onClick={() => setEditing('new')}><Plus size={17} aria-hidden="true" /> New journey</button>
    </div>
    {editing !== null && <JourneyEditor key={editing} record={journeys.find(({ id }) => id === editing)}
      trips={trips} tripsReady={tripsReady} busy={busy} close={() => setEditing(null)}
      save={async (id, data) => { if (await save(id, data)) setEditing(null); }} />}
    {journeys.length === 0 && <p className="travel-empty">Create a journey and add your first dated entry.</p>}
    <div className="journey-grid">
      {journeys.map(({ id, data }) => {
        const tripIds = data.trip_ids.filter((tripId) => knownTrips.has(tripId));
        return <article className="travel-panel journey-card" key={id}>
          {tripIds[0] && <JourneyCover key={tripIds[0]} tripId={tripIds[0]} userId={userId} trip={knownTrips.get(tripIds[0])} />}
          <header>
            <BookOpen size={24} aria-hidden="true" />
            <span>{data.status === 'complete' ? 'Completed' : 'Draft'}</span>
            <h3>{data.title}</h3>
            {data.summary && <p>{data.summary}</p>}
          </header>
          <div className="journey-card-body">
            <p>{data.entries.length} {data.entries.length === 1 ? 'entry' : 'entries'}</p>
            {data.entries.length > 0 && <details>
              <summary>Read entries</summary>
              {data.entries.map((entry, index) => <section key={index} className="journey-entry">
                <time dateTime={entry.date}>{entry.date}</time>
                <h4>{entry.title}</h4><p>{entry.story}</p>
              </section>)}
            </details>}
            {tripIds.map((tripId) => (
              <Link key={tripId} to={`/trips/${tripId}?tab=journal`}>{knownTrips.get(tripId).title} journal & photos</Link>
            ))}
            <div className="travel-actions">
              <button className="btn btn-secondary btn-sm" onClick={() => setEditing(id)}>Edit journey</button>
              <button className="btn btn-secondary btn-sm" disabled={busy}
                onClick={() => { if (window.confirm(`Remove ${data.title}?`)) remove(id); }}>Remove</button>
            </div>
          </div>
        </article>;
      })}
    </div>
  </section>;
}
