import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MapContainer, Marker, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Crosshair, LoaderCircle, MapPin, Search, X } from 'lucide-react';
import { reverseGeocode, searchPlaces } from '../api/geocoding';
import { OSM_ATTRIBUTION, OSM_TILE_URL } from '../utils/mapTiles';
import {
  buildPickedLocation,
  formatCoordinates,
  normalizeLongitude,
  parseCoordinateText,
  toLatLng,
} from '../utils/locationPicker';
import '../styles/location-picker.css';

const WORLD_VIEW = { center: [20.5937, 78.9629], zoom: 4 };

const pinIcon = L.divIcon({
  className: 'location-picker-pin',
  html: '<span class="location-picker-pin__body"></span><span class="location-picker-pin__shadow"></span>',
  iconSize: [30, 42],
  iconAnchor: [15, 40],
});

function MapEvents({ onPick, onTilesFailed }) {
  useMapEvents({
    click(event) { onPick(event.latlng.lat, event.latlng.lng); },
    tileerror() { onTilesFailed(); },
  });
  return null;
}

/** Keep the view on the pin; recompute size once the dialog has laid out. */
function MapFollower({ position, zoomOnMove }) {
  const map = useMap();
  useEffect(() => {
    const timer = setTimeout(() => map.invalidateSize({ pan: false }), 60);
    return () => clearTimeout(timer);
  }, [map]);
  useEffect(() => {
    if (!position) return;
    map.flyTo(position, zoomOnMove ? Math.max(map.getZoom(), 15) : map.getZoom(), { duration: 0.6 });
  }, [map, position, zoomOnMove]);
  return null;
}

/**
 * Reusable dialog for choosing a trip location: search, tap the map, or drag
 * the pin. Returns { latitude, longitude, name, address } on confirm.
 */
export default function LocationPicker({
  open,
  title = 'Choose a location',
  initialValue = null,
  confirmLabel = 'Use this location',
  onConfirm,
  onClose,
}) {
  const headingId = useId();
  const listId = useId();
  const searchRef = useRef(null);
  const returnFocusRef = useRef(null);
  const reverseAbortRef = useRef(null);
  const searchAbortRef = useRef(null);

  const initialPosition = toLatLng(initialValue?.latitude, initialValue?.longitude);
  const [position, setPosition] = useState(initialPosition);
  const [name, setName] = useState(initialValue?.name ?? '');
  const [address, setAddress] = useState(initialValue?.address ?? '');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [searchState, setSearchState] = useState('idle'); // idle | loading | done | unavailable | error
  const [activeIndex, setActiveIndex] = useState(-1);
  const [resolving, setResolving] = useState(false);
  const [tilesFailed, setTilesFailed] = useState(false);
  const [locating, setLocating] = useState(false);
  const [notice, setNotice] = useState('');
  const [flyKey, setFlyKey] = useState(0);
  const nameEditedRef = useRef(Boolean(initialValue?.name));
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Focus management: remember the opener, focus search, restore on close.
  useEffect(() => {
    if (!open) return undefined;
    returnFocusRef.current = document.activeElement;
    const timer = setTimeout(() => searchRef.current?.focus(), 30);
    const onKey = (event) => { if (event.key === 'Escape') onCloseRef.current?.(); };
    document.addEventListener('keydown', onKey);
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';
    return () => {
      clearTimeout(timer);
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      reverseAbortRef.current?.abort();
      searchAbortRef.current?.abort();
      returnFocusRef.current?.focus?.();
    };
  }, [open]);

  const describePin = (lat, lng) => {
    reverseAbortRef.current?.abort();
    const controller = new AbortController();
    reverseAbortRef.current = controller;
    setResolving(true);
    reverseGeocode(lat, lng, { signal: controller.signal })
      .then(({ result }) => {
        if (controller.signal.aborted) return;
        setAddress(result?.address ?? '');
        if (!nameEditedRef.current) setName(result?.name ?? '');
      })
      .catch(() => {
        if (!controller.signal.aborted) setAddress('');
      })
      .finally(() => { if (!controller.signal.aborted) setResolving(false); });
  };

  const placePin = (lat, lng, { describe = true, fly = false } = {}) => {
    const next = toLatLng(lat, normalizeLongitude(lng));
    if (!next) return;
    setPosition(next);
    setNotice('');
    if (fly) setFlyKey((key) => key + 1);
    if (describe) {
      nameEditedRef.current = false;
      setName('');
      setAddress('');
      describePin(next[0], next[1]);
    }
  };

  const chooseResult = (result) => {
    reverseAbortRef.current?.abort();
    searchAbortRef.current?.abort();
    setResolving(false);
    nameEditedRef.current = false;
    setName(result.name);
    setAddress(result.address);
    placePin(result.latitude, result.longitude, { describe: false, fly: true });
    setResults([]);
    setSearchState('idle');
  };

  const updateQuery = (event) => {
    searchAbortRef.current?.abort();
    setQuery(event.target.value);
    setResults([]);
    setActiveIndex(-1);
    setSearchState('idle');
  };

  const submitSearch = async (event) => {
    event.preventDefault();
    event.stopPropagation();
    const text = query.trim();
    const coords = parseCoordinateText(text);
    if (coords) {
      placePin(coords[0], coords[1], { fly: true });
      return;
    }
    if (activeIndex >= 0 && results[activeIndex]) {
      chooseResult(results[activeIndex]);
      return;
    }
    if (text.length < 2 || searchState === 'loading') return;

    const controller = new AbortController();
    searchAbortRef.current = controller;
    setResults([]);
    setSearchState('loading');
    try {
      const data = await searchPlaces(text, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setResults(data.results);
      setSearchState(data.available ? 'done' : 'unavailable');
    } catch (error) {
      if (controller.signal.aborted) return;
      setSearchState(error?.response?.status === 429 ? 'error' : 'unavailable');
    }
  };

  const onSearchKeyDown = (event) => {
    if (!results.length) return;
    if (event.key === 'ArrowDown') { event.preventDefault(); setActiveIndex((i) => (i + 1) % results.length); }
    if (event.key === 'ArrowUp') { event.preventDefault(); setActiveIndex((i) => (i <= 0 ? results.length - 1 : i - 1)); }
  };

  const useMyLocation = () => {
    if (!navigator.geolocation) { setNotice('This device cannot share its location.'); return; }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => { setLocating(false); placePin(pos.coords.latitude, pos.coords.longitude, { fly: true }); },
      (error) => {
        setLocating(false);
        setNotice(error?.code === 1
          ? 'Location permission is blocked. Search or tap the map instead.'
          : 'Your position could not be found. Search or tap the map instead.');
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
    );
  };

  const picked = position ? buildPickedLocation({ latitude: position[0], longitude: position[1], name, address }) : null;

  if (!open) return null;

  return createPortal(
    <div className="dialog-backdrop location-picker-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose?.(); }}>
      <div className="dialog location-picker" role="dialog" aria-modal="true" aria-labelledby={headingId}>
        <header className="location-picker__header">
          <h2 id={headingId} className="dialog__title">{title}</h2>
          <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={onClose} aria-label="Close location picker">
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        <form className="location-picker__search" role="search" onSubmit={submitSearch}>
          {searchState === 'loading'
            ? <LoaderCircle size={16} className="location-picker__spinner" aria-label="Searching" />
            : <Search size={16} aria-hidden="true" className="location-picker__search-icon" />}
          <input
            ref={searchRef}
            className="input"
            type="search"
            value={query}
            onChange={updateQuery}
            onKeyDown={onSearchKeyDown}
            placeholder="Search a place or address, or paste “lat, lng”"
            aria-label="Search for a place"
            role="combobox"
            aria-expanded={results.length > 0}
            aria-controls={listId}
            aria-activedescendant={activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
            autoComplete="off"
            maxLength={200}
          />
          <button type="submit" className="btn btn-secondary btn-sm" disabled={query.trim().length < 2 || searchState === 'loading'}>
            Search
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={useMyLocation} disabled={locating}>
            <Crosshair size={15} aria-hidden="true" /> {locating ? 'Locating…' : 'My location'}
          </button>
        </form>

        {results.length > 0 && (
          <ul className="location-picker__results" id={listId} role="listbox" aria-label="Matching places">
            {results.map((result, index) => (
              <li key={`${result.latitude},${result.longitude},${index}`} id={`${listId}-${index}`} role="option"
                aria-selected={index === activeIndex} className={index === activeIndex ? 'is-active' : ''}
                onMouseDown={(event) => event.preventDefault()} onClick={() => chooseResult(result)}>
                <MapPin size={15} aria-hidden="true" />
                <span><strong>{result.name}</strong><small>{result.address}</small></span>
              </li>
            ))}
          </ul>
        )}
        <div className="location-picker__messages" aria-live="polite">
          {searchState === 'done' && results.length === 0 && <p>No places matched. Try a nearby town, or tap the map.</p>}
          {searchState === 'unavailable' && <p>Place search is unavailable right now. Tap the map or paste coordinates instead.</p>}
          {searchState === 'error' && <p>Too many searches in a short time. Wait a moment, or tap the map.</p>}
          {tilesFailed && <p>Map tiles could not load. You can still search or paste coordinates.</p>}
          {notice && <p>{notice}</p>}
        </div>

        <div className="location-picker__map">
          <MapContainer center={initialPosition ?? WORLD_VIEW.center} zoom={initialPosition ? 15 : WORLD_VIEW.zoom}
            scrollWheelZoom worldCopyJump>
            <TileLayer url={OSM_TILE_URL} attribution={OSM_ATTRIBUTION} />
            <MapEvents onPick={(lat, lng) => placePin(lat, lng)} onTilesFailed={() => setTilesFailed(true)} />
            <MapFollower key={flyKey} position={flyKey ? position : null} zoomOnMove />
            {position && (
              <Marker position={position} icon={pinIcon} draggable keyboard={false}
                eventHandlers={{ dragend: (event) => { const { lat, lng } = event.target.getLatLng(); placePin(lat, lng); } }} />
            )}
          </MapContainer>
          {!position && <div className="location-picker__map-hint" aria-hidden="true">Tap the map to drop a pin</div>}
        </div>

        <div className="location-picker__selection">
          {position ? (
            <>
              <label className="location-picker__name">
                <span className="field-label">Name</span>
                <input className="input" value={name} maxLength={200} placeholder="Name this place"
                  onChange={(event) => { nameEditedRef.current = true; setName(event.target.value); }} />
              </label>
              <p className="location-picker__address">
                {resolving ? 'Looking up the address…' : address || 'No address found for this spot.'}
                <span className="location-picker__coords">{formatCoordinates(position[0], position[1])} · drag the pin to adjust</span>
              </p>
            </>
          ) : (
            <p className="location-picker__address">No location chosen yet.</p>
          )}
        </div>

        <div className="dialog__actions">
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={!picked} onClick={() => picked && onConfirm(picked)}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/**
 * A form field showing the chosen location with a button that opens the
 * picker. `value` is { latitude, longitude, name?, address? } or null.
 */
export function LocationField({
  label, value, onChange, pickerTitle, allowClear = true, disabled = false, emptyText = 'No map pin yet', confirmLabel,
}) {
  const [open, setOpen] = useState(false);
  const position = toLatLng(value?.latitude, value?.longitude);
  return (
    <div className="location-field">
      {label && <span className="field-label">{label}</span>}
      <div className={`location-field__row ${position ? 'has-value' : ''}`}>
        <MapPin size={16} aria-hidden="true" />
        <span className="location-field__value">
          {position ? (
            <>
              <strong>{value.name || 'Pinned location'}</strong>
              <small>{value.address || formatCoordinates(position[0], position[1])}</small>
            </>
          ) : <span className="location-field__empty">{emptyText}</span>}
        </span>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(true)} disabled={disabled}>
          {position ? 'Change' : 'Pick on map'}
        </button>
        {allowClear && position && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange(null)} disabled={disabled}>Clear</button>
        )}
      </div>
      {open && <LocationPicker
        open
        title={pickerTitle || `Choose ${String(label || 'a location').toLowerCase()}`}
        initialValue={value}
        confirmLabel={confirmLabel}
        onClose={() => setOpen(false)}
        onConfirm={(picked) => { setOpen(false); onChange(picked); }}
      />}
    </div>
  );
}
