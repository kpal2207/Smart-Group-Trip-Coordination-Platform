import React, { useMemo } from 'react';
import { MapContainer, TileLayer, Marker, useMapEvents } from 'react-leaflet';
import L from 'leaflet';

const DEFAULT_CENTER = [15.4909, 73.8278];

const pickerIcon = L.divIcon({
  html:
    '<svg width="26" height="36" viewBox="0 0 26 36" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
    '<path d="M13 1C6.4 1 1 6.3 1 12.8c0 9.2 12 22.2 12 22.2s12-13 12-22.2C25 6.3 19.6 1 13 1z" fill="#2563eb" stroke="#1e3a8a" stroke-width="2"/>' +
    '<circle cx="13" cy="13" r="5" fill="#ffffff"/></svg>',
  className: 'meeting-point-picker-pin',
  iconSize: [26, 36],
  iconAnchor: [13, 36],
});

function MapClickHandler({ onPick }) {
  useMapEvents({
    click(e) {
      if (e?.latlng) {
        onPick({
          latitude: Number(e.latlng.lat.toFixed(6)),
          longitude: Number(e.latlng.lng.toFixed(6)),
        });
      }
    },
  });
  return null;
}

const MeetingPointPicker = ({ latitude, longitude, onPick, disabled = false }) => {
  const parsedPosition = useMemo(() => {
    const lat = Number(latitude);
    const lng = Number(longitude);
    if (
      latitude !== '' &&
      longitude !== '' &&
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      lat >= -90 &&
      lat <= 90 &&
      lng >= -180 &&
      lng <= 180 &&
      !(lat === 0 && lng === 0)
    ) {
      return [lat, lng];
    }
    return null;
  }, [latitude, longitude]);

  const center = parsedPosition || DEFAULT_CENTER;

  return (
    <div
      className="meeting-point-picker"
      data-testid="meeting-point-picker"
      style={{
        marginTop: '12px',
        borderRadius: '10px',
        overflow: 'hidden',
        border: '1px solid rgba(148, 163, 184, 0.35)',
      }}
    >
      <div style={{ padding: '6px 10px', fontSize: '0.78rem', background: 'rgba(15, 23, 42, 0.06)', color: 'var(--text-muted)' }}>
        Click anywhere on the map to pick meeting-point coordinates.
      </div>
      <div style={{ height: '220px', width: '100%', pointerEvents: disabled ? 'none' : 'auto', opacity: disabled ? 0.6 : 1 }}>
        <MapContainer center={center} zoom={parsedPosition ? 13 : 6} style={{ height: '100%', width: '100%' }}>
          <TileLayer
            url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          />
          <MapClickHandler onPick={(coords) => !disabled && onPick?.(coords)} />
          {parsedPosition && <Marker position={parsedPosition} icon={pickerIcon} />}
        </MapContainer>
      </div>
    </div>
  );
};

export default MeetingPointPicker;
