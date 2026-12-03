/**
 * Pure helpers for the map location picker: coordinate validation shared by
 * every place a trip location is chosen, so all callers send the same shape.
 */

export const COORDINATE_DECIMALS = 6;

const round = (value) => Number(Number(value).toFixed(COORDINATE_DECIMALS));

/** A usable [lat, lng] or null. (0, 0) counts as "not set", like the backend. */
export function toLatLng(latitude, longitude) {
  if (latitude === '' || longitude === '' || latitude == null || longitude == null) return null;
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  if (lat === 0 && lng === 0) return null;
  return [round(lat), round(lng)];
}

/** Leaflet wraps longitudes past ±180 when the map is panned around the globe. */
export function normalizeLongitude(lng) {
  return round(((((Number(lng) + 180) % 360) + 360) % 360) - 180);
}

/** Parse "15.49, 73.82" (or with a space / semicolon) typed into the search box. */
export function parseCoordinateText(text) {
  const match = String(text || '').trim().match(/^(-?\d{1,2}(?:\.\d+)?)\s*[,; ]\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (!match) return null;
  return toLatLng(match[1], match[2]);
}

export function formatCoordinates(latitude, longitude) {
  const position = toLatLng(latitude, longitude);
  if (!position) return '';
  return `${position[0].toFixed(5)}, ${position[1].toFixed(5)}`;
}

/** Build the value handed back to callers when the user confirms a pin. */
export function buildPickedLocation({ latitude, longitude, name, address }) {
  const position = toLatLng(latitude, longitude);
  if (!position) return null;
  const cleanName = String(name || '').trim().slice(0, 200);
  return {
    latitude: position[0],
    longitude: position[1],
    name: cleanName || formatCoordinates(position[0], position[1]),
    address: String(address || '').trim().slice(0, 300),
  };
}
