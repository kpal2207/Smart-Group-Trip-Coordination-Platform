import React, { useSyncExternalStore } from 'react';
import { slowRequestTracker } from '../api/auth';

// Shown while any API request has been pending for a few seconds, which on
// the hosted backend usually means it is waking up after being idle.
const ServerWakeNotice = () => {
  const isSlow = useSyncExternalStore(
    slowRequestTracker.subscribe,
    slowRequestTracker.isSlow,
    () => false
  );

  if (!isSlow) return null;
  return (
    <div className="server-wake-notice" role="status" aria-live="polite">
      <span className="server-wake-notice__spinner" aria-hidden="true" />
      Connecting to the server… If the server has been idle, it may take a moment to wake up.
    </div>
  );
};

export default ServerWakeNotice;
