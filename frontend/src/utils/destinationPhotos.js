/**
 * Licensed destination photography resolver with deterministic in-memory caching.
 *
 * Resolution order:
 * 1. Host-selected cover photo (`coverUrl`), if provided.
 * 2. Exact destination photo matched by destination/city/region text or coordinates.
 * 3. Nearby-location photo in the same region (labelled with its actual location).
 * 4. Neutral travel photo fallback (also used if an image URL fails to load).
 */

export const NEUTRAL_TRAVEL_PHOTO = Object.freeze({
  id: 'neutral-road',
  src: '/images/destinations/neutral-road.jpg',
  location: 'Open scenic mountain road',
  region: 'Travel',
  sourcePage: 'https://commons.wikimedia.org/wiki/File:Mountain_Road_Trip_(Unsplash).jpg',
  license: 'CC0 1.0',
  licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
  artist: 'Jonatan Pie (r3dmax)',
  attribution: 'Photo by Jonatan Pie (r3dmax), CC0 via Wikimedia Commons',
});

export const DESTINATION_PHOTOS = Object.freeze([
  {
    id: 'nashik',
    src: '/images/destinations/nashik.jpg',
    location: 'Pandavleni Caves, Nashik, Maharashtra',
    region: 'Maharashtra',
    keywords: /\b(nashik|nasik|sula|pandavleni|godavari|trimbak|trimbakeshwar|panchavati)\b/i,
    coords: { lat: 19.9975, lng: 73.7898, radiusKm: 35 },
    sourcePage: 'https://commons.wikimedia.org/wiki/File:Pandavleni_Caves_Nashik.jpg',
    license: 'CC BY-SA 3.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/3.0',
    artist: 'Katyare',
    attribution: 'Photo by Katyare, CC BY-SA 3.0 via Wikimedia Commons',
  },
  {
    id: 'goa-coast',
    src: '/images/destinations/goa-coast.jpg',
    location: 'Mandrem Beach, Goa',
    region: 'Konkan & Goa',
    keywords: /\b(goa|mandrem|baga|calangute|anjuna|panaji|panjim|konkan|gokarna|varkala|alibaug|beach|coast|coastal|island|sea|ocean|bay|riviera|shore)\b/i,
    coords: { lat: 15.4909, lng: 73.8278, radiusKm: 90 },
    sourcePage: 'https://commons.wikimedia.org/wiki/File:Mandrem_Beach_and_Mandrem_River,_Mandrem,_Goa,_India_(edit).jpg',
    license: 'CC BY 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0',
    artist: 'Vyacheslav Argenberg (derivative by UnpetitproleX)',
    attribution: 'Photo by Vyacheslav Argenberg / UnpetitproleX, CC BY 4.0 via Wikimedia Commons',
  },
  {
    id: 'himalaya',
    src: '/images/destinations/himalaya.jpg',
    location: 'Khardung La Pass, Ladakh',
    region: 'Himalayas',
    keywords: /\b(himalaya|ladakh|leh|khardung|manali|shimla|spiti|kasol|mussoorie|darjeeling|sikkim|nainital|mountain|pass|alps|peak|trek|snow|everest)\b/i,
    coords: { lat: 34.1526, lng: 77.5771, radiusKm: 250 },
    sourcePage: 'https://commons.wikimedia.org/wiki/File:Khardung_La_(pass),_Mountain_road,_Ladakh,_North_India.jpg',
    license: 'CC BY 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0',
    artist: 'Vyacheslav Argenberg',
    attribution: 'Photo by Vyacheslav Argenberg, CC BY 4.0 via Wikimedia Commons',
  },
  {
    id: 'rajasthan-desert',
    src: '/images/destinations/rajasthan-desert.jpg',
    location: 'Sam Sand Dunes, Jaisalmer, Rajasthan',
    region: 'Rajasthan',
    keywords: /\b(jaisalmer|rajasthan|thar|sam dunes|jodhpur|bikaner|pushkar|jaipur|udaipur|desert|dune|kutch|rann|sahara|dubai)\b/i,
    coords: { lat: 26.9157, lng: 70.9083, radiusKm: 200 },
    sourcePage: 'https://commons.wikimedia.org/wiki/File:Sam_dunes_(Jaisalmer).jpg',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
    artist: 'Roshanrajverma',
    attribution: 'Photo by Roshanrajverma, CC BY-SA 4.0 via Wikimedia Commons',
  },
  {
    id: 'munnar-hills',
    src: '/images/destinations/munnar-hills.jpg',
    location: 'Munnar Tea Gardens, Kerala',
    region: 'Southern Western Ghats',
    keywords: /\b(munnar|kerala|wayanad|coorg|kodagu|ooty|kodaikanal|forest|tea|jungle|wildlife|safari|national park|waterfall|falls|lake)\b/i,
    coords: { lat: 10.0889, lng: 77.0595, radiusKm: 150 },
    sourcePage: 'https://commons.wikimedia.org/wiki/File:Munnar_tea_gardens.jpg',
    license: 'Public domain',
    licenseUrl: '',
    artist: 'Wikimedia Commons contributor',
    attribution: 'Public domain via Wikimedia Commons',
  },
  {
    id: 'mumbai-city',
    src: '/images/destinations/mumbai-city.jpg',
    location: 'Marine Drive, Mumbai, Maharashtra',
    region: 'Mumbai Metropolitan',
    keywords: /\b(mumbai|marine drive|colaba|bandra|city|metro|downtown|delhi|bengaluru|bangalore|hyderabad|chennai|kolkata|london|paris|tokyo|new york|singapore)\b/i,
    coords: { lat: 19.0760, lng: 72.8777, radiusKm: 40 },
    sourcePage: 'https://commons.wikimedia.org/wiki/File:Marine_Drive_Mumbai.jpg',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
    artist: 'Gannu03',
    attribution: 'Photo by Gannu03, CC BY-SA 4.0 via Wikimedia Commons',
  },
]);

export const NEARBY_REGION_PHOTOS = Object.freeze([
  {
    id: 'western-ghats',
    src: '/images/destinations/western-ghats.jpg',
    location: 'Western Ghats, Maharashtra',
    region: 'Maharashtra',
    keywords: /\b(igatpuri|bhandardara|kasara|lonavala|khandala|mahabaleshwar|panchgani|matheran|karjat|pune|satara|kolhapur|sahyadri|western ghats|maharashtra|shirdi|saputara|aurangabad|ellora|ajanta|lavasa|mulshi)\b/i,
    coords: { lat: 19.2, lng: 73.6, radiusKm: 250 },
    sourcePage: 'https://commons.wikimedia.org/wiki/File:Western_Ghats_of_India.jpg',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
    artist: 'Satyacr7',
    attribution: 'Photo by Satyacr7, CC BY-SA 4.0 via Wikimedia Commons',
  },
]);

const resolvedPhotoCache = new Map();

function toRadians(deg) {
  return (deg * Math.PI) / 180;
}

export function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function parseCoord(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function matchByCoords(entries, lat, lng) {
  if (lat === null || lng === null) return null;
  let best = null;
  let bestDist = Infinity;
  for (const entry of entries) {
    if (!entry.coords) continue;
    const dist = haversineKm(lat, lng, entry.coords.lat, entry.coords.lng);
    if (dist <= entry.coords.radiusKm && dist < bestDist) {
      best = entry;
      bestDist = dist;
    }
  }
  return best;
}

/**
 * Resolve and cache the cover photo for a trip or destination.
 * @param {object} params
 * @param {string} [params.destination]
 * @param {string} [params.title]
 * @param {string} [params.city]
 * @param {string} [params.region]
 * @param {number|string|null} [params.lat]
 * @param {number|string|null} [params.lng]
 * @param {string|null} [params.coverUrl]
 */
export function resolveDestinationPhoto({
  destination = '',
  title = '',
  city = '',
  region = '',
  lat = null,
  lng = null,
  coverUrl = null,
} = {}) {
  const cleanCover = typeof coverUrl === 'string' ? coverUrl.trim() : '';
  const numLat = parseCoord(lat);
  const numLng = parseCoord(lng);
  const searchText = [destination, city, region, title]
    .map((v) => String(v || '').trim())
    .filter(Boolean)
    .join(' ');

  const cacheKey = `${cleanCover}|${searchText.toLowerCase()}|${numLat ?? ''}|${numLng ?? ''}`;
  if (resolvedPhotoCache.has(cacheKey)) {
    return resolvedPhotoCache.get(cacheKey);
  }

  let resolved;

  if (cleanCover) {
    resolved = {
      id: 'host-cover',
      src: cleanCover,
      fallbackSrc: NEUTRAL_TRAVEL_PHOTO.src,
      matchType: 'host',
      location: String(destination || title || 'Trip cover').trim(),
      actualLocation: null,
      attribution: null,
      license: null,
      sourcePage: null,
    };
  } else {
    const exactMatch = (searchText && DESTINATION_PHOTOS.find((entry) => entry.keywords.test(searchText)))
      || matchByCoords(DESTINATION_PHOTOS, numLat, numLng);

    if (exactMatch) {
      resolved = {
        ...exactMatch,
        fallbackSrc: NEUTRAL_TRAVEL_PHOTO.src,
        matchType: 'destination',
        actualLocation: exactMatch.location,
      };
    } else {
      const nearbyMatch = (searchText && NEARBY_REGION_PHOTOS.find((entry) => entry.keywords.test(searchText)))
        || matchByCoords(NEARBY_REGION_PHOTOS, numLat, numLng);

      if (nearbyMatch) {
        resolved = {
          ...nearbyMatch,
          fallbackSrc: NEUTRAL_TRAVEL_PHOTO.src,
          matchType: 'nearby',
          actualLocation: nearbyMatch.location,
        };
      } else {
        resolved = {
          ...NEUTRAL_TRAVEL_PHOTO,
          fallbackSrc: NEUTRAL_TRAVEL_PHOTO.src,
          matchType: 'neutral',
          actualLocation: null,
        };
      }
    }
  }

  resolvedPhotoCache.set(cacheKey, resolved);
  return resolved;
}

export function clearDestinationPhotoCache() {
  resolvedPhotoCache.clear();
}
