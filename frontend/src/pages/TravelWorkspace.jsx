import React, { useContext, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bookmark, CalendarDays, Compass, MapPin, Plus } from 'lucide-react';
import { getAtlasStops, getTravelRecords, saveTravelRecord, deleteTravelRecord } from '../api/travel';
import { AuthContext } from '../context/AuthContext';
import TravelNav from '../components/TravelNav';
import TravelMap from '../components/TravelMap';
import { useMyTrips } from '../hooks/useMyTrips';
import Vacay from '../components/Vacay';
import Journey from '../components/Journey';

const titles = {
  atlas: ['Atlas', 'See your trip stops, meeting points, and saved places together.'],
  collections: ['Collections', 'Keep places you want to visit and places you’ve already explored.'],
  journey: ['Journey', 'Write the story behind your trips.'],
  vacay: ['Vacay', 'Plan time off around your trips and track your annual allowance.'],
};
const hasCoordinates = ({ latitude, longitude }) => Number.isFinite(latitude) && Number.isFinite(longitude);
const statuses = { idea: 'Idea', planned: 'Want to go', visited: 'Visited' };

function PlaceEditor({ record, collection, save, close, busy }) {
  const data = record?.data;
  return <form className="travel-form" onSubmit={(event) => {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    const coordinate = (key) => fields[key] === '' ? null : Number(fields[key]);
    save(record?.id, {
      ...fields, kind: 'place', latitude: coordinate('latitude'), longitude: coordinate('longitude'),
    });
  }}>
    <label>Name<input name="name" defaultValue={data?.name} maxLength={120} required /></label>
    <label>Collection<input name="collection" defaultValue={data?.collection ?? collection} maxLength={120} required /></label>
    <label>Location<input name="location" defaultValue={data?.location} maxLength={240} /></label>
    <label>Status<select name="status" defaultValue={data?.status}>
      {Object.entries(statuses).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
    </select></label>
    <label>Latitude<input name="latitude" type="number" step="any" min="-90" max="90" defaultValue={data?.latitude} /></label>
    <label>Longitude<input name="longitude" type="number" step="any" min="-180" max="180" defaultValue={data?.longitude} /></label>
    <div className="travel-actions">
      <button className="btn btn-primary" disabled={busy}>Save place</button>
      <button className="btn btn-secondary" type="button" onClick={close}>Cancel</button>
    </div>
  </form>;
}

function PlacesOrAtlas({ isAtlas, records, trips, stops, save, remove, busy }) {
  const [collection, setCollection] = useState('');
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState(null);
  const [editor, setEditor] = useState(null);
  const places = records.filter(({ data }) => data.kind === 'place');
  const collections = [...new Set(places.map(({ data }) => data.collection))].sort();
  const rows = useMemo(() => {
    const knownTrips = new Map(trips.map((trip) => [trip.id, trip]));
    const personal = records.filter(({ data }) => data.kind === 'place')
      .map(({ id, data }) => ({ ...data, key: `place-${id}`, id }));
    const tripPoints = isAtlas ? [
      ...trips.map((trip) => ({
        key: `trip-${trip.id}`, name: trip.meeting_point_name || trip.title, location: trip.destination,
        latitude: trip.meeting_point_lat, longitude: trip.meeting_point_lng, tripId: trip.id,
      })),
      ...stops.filter((stop) => knownTrips.has(stop.trip_id)).map((stop) => ({
        ...stop, key: `stop-${stop.id}`, name: stop.title, location: knownTrips.get(stop.trip_id).title, tripId: stop.trip_id,
      })),
    ].filter(hasCoordinates) : [];
    return [...tripPoints, ...personal].filter((point) =>
      (!collection || point.collection === collection) && (!status || point.status === status) &&
      `${point.name} ${point.location || ''}`.toLowerCase().includes(search.trim().toLowerCase()));
  }, [records, trips, stops, isAtlas, collection, status, search]);
  const points = useMemo(() => rows.filter(hasCoordinates), [rows]);
  return <div className="travel-map-layout">
    <section className="travel-panel" aria-label={isAtlas ? 'Atlas locations' : 'Saved places'}>
      <div className="travel-section-heading">
        <h2>{isAtlas ? 'Locations' : 'Saved places'}</h2>
        {!isAtlas && <button className="btn btn-primary btn-sm" onClick={() => setEditor('new')}>
          <Plus size={15} aria-hidden="true" /> Add place
        </button>}
      </div>
      {!isAtlas && editor !== null && <PlaceEditor key={editor} record={places.find(({ id }) => id === editor)}
        collection={collection} busy={busy} close={() => setEditor(null)}
        save={async (id, data) => { if (await save(id, data)) setEditor(null); }} />}
      <div className="travel-form travel-filters">
        <label>Search<input type="search" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
        {!isAtlas && <>
          <label>Collection<select value={collection} onChange={(event) => setCollection(event.target.value)}>
            <option value="">All collections</option>
            {collections.map((name) => <option key={name}>{name}</option>)}
          </select></label>
          <label>Status<select value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="">All statuses</option>
            {Object.entries(statuses).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
          </select></label>
        </>}
      </div>
      {rows.length === 0 && <p className="travel-empty">{isAtlas
        ? 'No matching locations. Add coordinates to a trip stop or save a place in Collections.'
        : 'No matching places. Add a place to start a collection.'}</p>}
      <ul className="travel-list">
        {rows.map((row) => <li key={row.key} data-selected={selected === row.key}>
          <div><strong>{row.name}</strong><p>{[row.location, row.collection, statuses[row.status]].filter(Boolean).join(' · ')}</p></div>
          <div className="travel-actions">
            {hasCoordinates(row) && <button className="btn btn-secondary btn-sm" aria-label={`Show ${row.name} on map`}
              onClick={() => setSelected(row.key)}><MapPin size={15} aria-hidden="true" /> Map</button>}
            {row.tripId && <Link to={`/trips/${row.tripId}?tab=plan`}>Open trip</Link>}
            {!isAtlas && <>
              <button className="btn btn-secondary btn-sm" onClick={() => setEditor(row.id)}>Edit</button>
              <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => {
                if (window.confirm(`Remove ${row.name} from your collection?`)) remove(row.id);
              }}>Remove</button>
            </>}
          </div>
        </li>)}
      </ul>
    </section>
    <TravelMap points={points} selected={points.find((point) => point.key === selected)} onSelect={setSelected} />
  </div>;
}

export default function TravelWorkspace({ view }) {
  const { user } = useContext(AuthContext);
  const tripQuery = useMyTrips();
  const { trips, isOfflineReadOnly } = tripQuery;
  const tripsNeedRetry = tripQuery.isOnline && (tripQuery.isError || tripQuery.hasCachedSnapshot);
  const queryClient = useQueryClient();
  const key = ['travel-records', user.id];
  const records = useQuery({ queryKey: key, queryFn: (options) => getTravelRecords(options).then(({ data }) => data) });
  const atlas = useQuery({
    queryKey: ['travel-atlas', user.id], enabled: view === 'atlas',
    queryFn: (options) => getAtlasStops(options).then(({ data }) => data),
  });
  const mutation = useMutation({
    mutationFn: ({ id, data }) => data ? saveTravelRecord(id, data) : deleteTravelRecord(id),
    networkMode: 'always',
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key }),
  });
  const change = async (id, data) => {
    if (isOfflineReadOnly || !navigator.onLine) return false;
    try {
      await mutation.mutateAsync({ id, data });
      return true;
    } catch {
      return false;
    }
  };
  const props = {
    records: records.data ?? [], trips, userId: user.id,
    save: change, remove: (id) => change(id), busy: mutation.isPending || isOfflineReadOnly,
  };
  const [title, description] = titles[view];
  const detail = mutation.error?.response?.data?.detail;
  const descriptionText = typeof detail === 'string' ? detail : Array.isArray(detail) ? detail[0]?.msg : null;
  const Icon = { atlas: MapPin, collections: Bookmark, journey: Compass, vacay: CalendarDays }[view];
  return <div className="page travel-workspace">
    <TravelNav />
    <header className="travel-hero">
      <Icon size={34} aria-hidden="true" />
      <div><h1>{title}</h1><p>{description}</p></div>
    </header>
    {isOfflineReadOnly && !tripQuery.isOnline && <p role="status">Reconnect to save changes to your travel workspace.</p>}
    {mutation.isError && <p role="alert">{descriptionText || 'Could not save your change. Try again.'}</p>}
    {tripsNeedRetry && <p role="alert">Could not load your trips. <button type="button" onClick={() => tripQuery.refetch()}>Retry trips</button></p>}
    {view === 'atlas' && atlas.isError && <p role="alert">Some trip locations could not load.</p>}
    {records.isPending && <p role="status">Loading your workspace…</p>}
    {records.isError && <p role="alert">Could not load your workspace. <button onClick={() => records.refetch()}>Retry</button></p>}
    {records.isSuccess && (view === 'vacay' ? <Vacay {...props} />
      : view === 'journey' ? <Journey {...props} tripsReady={tripQuery.isSuccess && !isOfflineReadOnly} />
      : <PlacesOrAtlas key={view} {...props} isAtlas={view === 'atlas'} stops={atlas.data ?? []} />)}
  </div>;
}
