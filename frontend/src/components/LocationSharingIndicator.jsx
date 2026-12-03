import React from 'react';
import { Link } from 'react-router-dom';
import { EyeOff, X } from 'lucide-react';
import { useLocationSharing } from '../context/LocationSharingContext';
import { SHARING_STATUS } from '../utils/locationSharingSession';

/**
 * Visible everywhere while GPS sharing runs, because it now continues across
 * pages: tells the user it is on and gives a one-tap way to stop it.
 */
export default function LocationSharingIndicator() {
  const sharing = useLocationSharing();
  if (!sharing.isActive) return null;
  const weak = sharing.status === SHARING_STATUS.WEAK || sharing.fixIsStale || sharing.syncError;
  const label = sharing.status === SHARING_STATUS.STARTING ? 'Finding GPS…' : weak ? 'Sharing (weak signal)' : 'Sharing location';
  return (
    <div className={`sharing-indicator ${weak ? 'is-weak' : ''}`} role="status" data-testid="sharing-indicator">
      <Link to={`/trips/${sharing.tripId}?tab=convoy`} className="sharing-indicator__link"
        title={sharing.ghostMode ? 'Sharing in Ghost Mode — open Live Convoy' : 'Sharing your location — open Live Convoy'}>
        <span className="sharing-indicator__dot" aria-hidden="true" />
        {sharing.ghostMode && <EyeOff size={13} aria-label="Ghost Mode on" />}
        <span className="sharing-indicator__label">{label}</span>
      </Link>
      <button type="button" className="sharing-indicator__stop" onClick={() => sharing.stopSharing()}
        aria-label="Stop sharing my location">
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
}
