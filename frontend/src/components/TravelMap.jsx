import React, { useEffect } from 'react';
import { CircleMarker, MapContainer, TileLayer, Tooltip, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { OSM_TILE_URL, OSM_ATTRIBUTION } from '../utils/mapTiles';

function Viewport({ points, selected }) {
  const map = useMap();
  useEffect(() => {
    if (selected) map.setView([selected.latitude, selected.longitude], 13);
    else if (points.length) map.fitBounds(points.map(({ latitude, longitude }) => [latitude, longitude]), {
      padding: [28, 28], maxZoom: 12,
    });
  }, [map, points, selected]);
  return null;
}

export default function TravelMap({ points, selected, onSelect }) {
  return <div className="travel-map">
    <MapContainer center={[22, 78]} zoom={4} scrollWheelZoom={false}>
      <TileLayer url={OSM_TILE_URL} attribution={OSM_ATTRIBUTION} />
      <Viewport points={points} selected={selected} />
      {points.map((point) => (
        <CircleMarker key={point.key} center={[point.latitude, point.longitude]} radius={point.key === selected?.key ? 10 : 7}
          pathOptions={{ color: '#fff', weight: 2, fillColor: point.status === 'visited' ? '#168251' : '#0e6b63', fillOpacity: 1 }}
          eventHandlers={{ click: () => onSelect(point.key) }}>
          <Tooltip>{point.name}</Tooltip>
        </CircleMarker>
      ))}
    </MapContainer>
  </div>;
}
