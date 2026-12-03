import React, { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays, Map, MapPin, Maximize2, Minimize2, Navigation } from 'lucide-react';
import { CircleMarker, MapContainer, Marker, TileLayer, Tooltip, useMap } from 'react-leaflet';
import { divIcon } from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { getItinerarySnapshot, itineraryQueryKey } from '../api/itinerary';
import { getTripRoute } from '../api/trip';
import { getItineraryLegs, loadItineraryEstimates } from '../utils/itineraryDrive';
import { itineraryCalendar } from '../utils/itineraryCalendar';
import { downloadBlob } from '../utils/downloadBlob';
import { OSM_ATTRIBUTION, OSM_TILE_URL } from '../utils/mapTiles';
import { validateLatLngPair } from '../utils/tripRouteUtils';
import { offlineTripCache } from '../utils/offlineTripCache';
import { ACTIVE_USER_STORAGE_KEY, loadTripPlanSnapshot, offlineSnapshotQueryOptions } from '../utils/offlineTripQueries';
import TripPlanPanel from './TripPlanPanel';
import SavedPlacesPanel from './SavedPlacesPanel';
import TripMeetingPoint from './TripMeetingPoint';
import NextStopWeather from './NextStopWeather';
import AIItineraryAssistant from './AIItineraryAssistant';

const DEFAULT_CENTER = [20.5937, 78.9629];
const EMPTY_STOPS = [];
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });

function MapViewport({ destination, pins, selectedPin }) {
  const map = useMap();

  useEffect(() => {
    const points = pins.map(({ position }) => position);
    if (destination) points.push(destination.position);
    const updateView = () => {
      map.invalidateSize({ pan: false });
      const size = map.getSize();
      if (!size.x || !size.y) return;
      if (selectedPin) map.setView(selectedPin.position, Math.max(map.getZoom(), 14));
      else if (points.length > 1) map.fitBounds(points, { padding: [32, 32], maxZoom: 15 });
      else map.setView(points[0] ?? DEFAULT_CENTER, points.length ? 14 : 5);
    };
    updateView();
    const observer = new ResizeObserver(updateView);
    observer.observe(map.getContainer());
    return () => observer.disconnect();
  }, [destination, map, pins, selectedPin]);

  return null;
}

export default function TripPlanWorkspace({
  trip, user, canEdit, destination, isOfflineReadOnly, cacheTripId,
  onOpenConvoy, onPlanChanged, searchOrigin, searchOriginLabel,
}) {
  const [mobileView, setMobileView] = useState('map');
  const [mapExpanded, setMapExpanded] = useState(false);
  const [chosenDay, setChosenDay] = useState(null);
  const [chosenStop, setChosenStop] = useState(null);
  const [showEstimates, setShowEstimates] = useState(false);
  const userId = user.id;
  const plan = useQuery({
    ...offlineSnapshotQueryOptions,
    queryKey: [...itineraryQueryKey(trip.id, userId), isOfflineReadOnly],
    queryFn: ({ signal }) => loadTripPlanSnapshot({
      user, tripId: cacheTripId, fetchPlan: getItinerarySnapshot, cache: offlineTripCache,
      getActiveUserId: () => localStorage.getItem(ACTIVE_USER_STORAGE_KEY), signal, isOnline: !isOfflineReadOnly,
    }),
    staleTime: 0, refetchOnWindowFocus: !isOfflineReadOnly, refetchInterval: isOfflineReadOnly ? false : 60_000,
  });
  const itinerary = plan.isSuccess ? plan.data.stops : EMPTY_STOPS;
  const nextStop = itinerary.find(({ id }) => id === plan.data?.next_stop_id);
  const readOnly = isOfflineReadOnly || plan.data?.offline === true;
  const days = [...new Set(itinerary.map((stop) => stop.stop_date))];
  const day = days.includes(chosenDay) ? chosenDay : days[0];
  const legs = useMemo(() => getItineraryLegs(itinerary.filter((stop) => stop.stop_date === day)), [itinerary, day]);
  const estimates = useQuery({
    queryKey: ['trip-itinerary-drive', trip.id, userId, day, legs],
    queryFn: ({ signal }) => loadItineraryEstimates(legs, (from, to, options) => getTripRoute(trip.id, from, to, options), signal),
    enabled: !readOnly && showEstimates && legs.length > 0,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const pins = useMemo(() => itinerary.filter((stop) => stop.stop_date === day).flatMap((stop, index) => {
    const coordinates = validateLatLngPair(stop.latitude, stop.longitude);
    return coordinates ? [{
      id: stop.id, title: stop.title, number: index + 1, position: [coordinates.latitude, coordinates.longitude],
    }] : [];
  }), [itinerary, day]);
  const selectedPin = pins.find(({ id }) => id === chosenStop);

  const showMapDay = (date, stopId = null) => {
    setChosenDay(date);
    setChosenStop(stopId);
    setMobileView('map');
  };

  const highlightRow = (stopId) => {
    setChosenStop(stopId);
    setMapExpanded(false);
    setMobileView('schedule');
    requestAnimationFrame(() => document.getElementById(`itinerary-stop-${stopId}`)?.scrollIntoView({ block: 'nearest' }));
  };

  if (readOnly) {
    return (
      <div className="trip-planner-schedule trip-planner-offline">
        {plan.data?.savedAt && <p role="status">Read-only itinerary · Saved {new Date(plan.data.savedAt).toLocaleString()}</p>}
        {nextStop && <TripMeetingPoint destination={null} nextStop={nextStop} showDirections={false} />}
        <TripPlanPanel trip={trip} userId={userId} planQuery={plan} canEdit={false} nextStopId={nextStop?.id} />
      </div>
    );
  }

  return (
    <div className="trip-planner" data-mobile-view={mobileView} data-map-expanded={mapExpanded}>
      <div className="trip-planner-view-switch" role="group" aria-label="Planner view">
        <button type="button" aria-pressed={mobileView === 'schedule'} onClick={() => setMobileView('schedule')}>
          <CalendarDays size={16} aria-hidden="true" /> Schedule
        </button>
        <button type="button" aria-pressed={mobileView === 'map'} onClick={() => setMobileView('map')}>
          <Map size={16} aria-hidden="true" /> Map
        </button>
        <button type="button" aria-pressed={mobileView === 'places'} onClick={() => setMobileView('places')}>
          <MapPin size={16} aria-hidden="true" /> Places
        </button>
      </div>
      <div className="trip-planner-schedule">
        {canEdit && <AIItineraryAssistant
          trip={trip}
          userId={userId}
          canApply={canEdit}
          existingStops={itinerary}
          onApplied={onPlanChanged}
        />}
        <div className="trip-plan-export trip-plan-actions">
          <button type="button" className="btn btn-secondary btn-sm" disabled={!plan.isSuccess} onClick={() => window.print()}>Print itinerary</button>
          <button type="button" className="btn btn-secondary btn-sm" disabled={!itinerary.length} onClick={() => downloadBlob(
            new Blob([itineraryCalendar(trip.id, itinerary)], { type: 'text/calendar;charset=utf-8' }), `trip-${trip.id}-itinerary.ics`,
          )}>Download stops calendar</button>
        </div>
        {days.length > 0 && (
          <div className="trip-itinerary-drive">
            <button type="button" className="btn btn-secondary btn-sm" aria-pressed={showEstimates}
              onClick={() => setShowEstimates((visible) => !visible)}>
              {showEstimates ? 'Hide drive estimates' : 'Show drive estimates'}
            </button>
            {showEstimates && <p role="status">
              {dateFormat.format(new Date(`${day}T00:00:00Z`))} · {legs.length === 0
                ? 'Add at least two stops.' : estimates.isPending ? 'Calculating drive estimates…' : 'Estimates appear between stops.'}
            </p>}
          </div>
        )}
        <TripPlanPanel
          trip={trip} userId={userId} planQuery={plan} canEdit={canEdit} nextStopId={nextStop?.id}
          selectedStopId={selectedPin?.id} onPlanChanged={onPlanChanged}
          driveEstimates={showEstimates ? estimates.data : undefined}
          mappedDay={day} onSelectDay={showMapDay}
          onSelectStop={(stop) => showMapDay(stop.stop_date, stop.id)}
        />
        {(destination || nextStop) && (
          <div className="trip-planner-destination">
            <TripMeetingPoint destination={destination} nextStop={nextStop} />
            {nextStop && <NextStopWeather key={`${nextStop.id}:${nextStop.stop_date}`} tripId={trip.id} userId={userId} stop={nextStop} />}
          </div>
        )}
      </div>
      <div className="trip-planner-center">
        <section className="trip-planner-map" aria-labelledby="trip-planner-map-title">
          <div className="trip-planner-map-header">
            <h2 id="trip-planner-map-title">Planning map</h2>
            <div className="trip-planner-map-actions">
              <button className="btn btn-secondary btn-sm" type="button" onClick={onOpenConvoy}>
                <Navigation size={15} aria-hidden="true" /> Live Convoy
              </button>
              <button className="btn btn-secondary btn-sm trip-planner-expand" type="button" aria-pressed={mapExpanded}
                onClick={() => setMapExpanded((expanded) => !expanded)}>
                {mapExpanded ? <Minimize2 size={15} aria-hidden="true" /> : <Maximize2 size={15} aria-hidden="true" />}
                {mapExpanded ? 'Show panels' : 'Expand map'}
              </button>
            </div>
            {days.length > 0 && (
              <label className="trip-planner-day-picker">
                Map day
                <select value={day} onChange={(event) => { setChosenDay(event.target.value); setChosenStop(null); }}>
                  {days.map((date) => <option key={date} value={date}>{dateFormat.format(new Date(`${date}T00:00:00Z`))}</option>)}
                </select>
              </label>
            )}
            {day && pins.length === 0 && <p className="trip-plan-unmapped">This day has no stops with coordinates.</p>}
          </div>
          <div className="trip-planner-map-canvas">
            <MapContainer center={destination?.position ?? DEFAULT_CENTER} zoom={destination ? 14 : 5} scrollWheelZoom={false}>
              <TileLayer url={OSM_TILE_URL} attribution={OSM_ATTRIBUTION} />
              <MapViewport destination={destination} pins={pins} selectedPin={selectedPin} />
              {destination && (
                <CircleMarker center={destination.position} radius={9} pathOptions={{ color: '#fff', weight: 3, fillColor: '#0e6b63', fillOpacity: 1 }}>
                  <Tooltip direction="top">{destination.name}</Tooltip>
                </CircleMarker>
              )}
              {pins.map((pin) => (
                <Marker key={pin.id} position={pin.position} title={`Stop ${pin.number}: ${pin.title}`} alt={`Stop ${pin.number}: ${pin.title}`}
                  icon={divIcon({
                    className: `trip-plan-map-pin${pin.id === selectedPin?.id ? ' is-selected' : ''}`,
                    html: String(pin.number), iconSize: [32, 32], iconAnchor: [16, 16],
                  })}
                  zIndexOffset={pin.id === selectedPin?.id ? 1000 : pin.number}
                  eventHandlers={{ click: () => highlightRow(pin.id) }}>
                  <Tooltip direction="top" offset={[0, -16]}>{pin.title}</Tooltip>
                </Marker>
              ))}
            </MapContainer>
          </div>
        </section>
      </div>
      <SavedPlacesPanel trip={trip} userId={userId} canEdit={canEdit} searchOrigin={searchOrigin} searchOriginLabel={searchOriginLabel} />
    </div>
  );
}
