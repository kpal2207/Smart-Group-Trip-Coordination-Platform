import { memo, useEffect, useMemo, useState } from 'react';
import { NEUTRAL_TRAVEL_PHOTO, resolveDestinationPhoto } from '../../utils/destinationPhotos';

/**
 * Destination cover photography with deterministic caching, nearby-region
 * labelling, and automatic fallback to a neutral travel photo on load error.
 */
function DestinationArt({
  destination = '',
  title = '',
  city = '',
  region = '',
  lat = null,
  lng = null,
  coverUrl = null,
  loading = 'lazy',
  sizes = '(max-width: 760px) 100vw, 400px',
  showLocationBadge = true,
  className = '',
}) {
  const photo = useMemo(
    () => resolveDestinationPhoto({ destination, title, city, region, lat, lng, coverUrl }),
    [destination, title, city, region, lat, lng, coverUrl],
  );
  const [failedSrc, setFailedSrc] = useState(null);

  useEffect(() => {
    setFailedSrc(null);
  }, [photo.src]);

  const isFallback = failedSrc === photo.src;
  const activeSrc = isFallback ? (photo.fallbackSrc || NEUTRAL_TRAVEL_PHOTO.src) : photo.src;
  const activeMatchType = isFallback ? 'neutral' : photo.matchType;
  const showNearbyLabel = !isFallback && showLocationBadge && photo.matchType === 'nearby' && photo.actualLocation;

  return (
    <div
      className={`destination-art ${className}`.trim()}
      data-photo-id={isFallback ? NEUTRAL_TRAVEL_PHOTO.id : photo.id}
      data-photo-match={activeMatchType}
      data-photo-location={isFallback ? NEUTRAL_TRAVEL_PHOTO.location : photo.location}
      data-photo-fallback={isFallback ? 'true' : 'false'}
    >
      <img
        className="destination-art__img"
        src={activeSrc}
        alt=""
        loading={loading}
        decoding="async"
        sizes={sizes}
        onError={() => {
          if (activeSrc !== NEUTRAL_TRAVEL_PHOTO.src) {
            setFailedSrc(photo.src);
          }
        }}
      />
      {showNearbyLabel && (
        <span className="destination-art__badge" title={`Showing nearby location: ${photo.actualLocation}`}>
          Nearby: {photo.actualLocation}
        </span>
      )}
    </div>
  );
}

export default memo(DestinationArt);
