import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AuthContext } from './AuthContext';
import { submitTelemetry } from '../api/telemetry';
import {
  SHARING_STATUS,
  createLocationSharingSession,
  isFixStale,
  isSharingActive,
} from '../utils/locationSharingSession';

/**
 * Owns the single GPS sharing session for the signed-in user, above the router,
 * so changing trip tabs or pages never restarts or drops the watch.
 *
 * Ghost Mode is a per-trip preference kept on this device. It applies to every
 * ping sent while sharing; with sharing off it only remembers the choice.
 */
const LocationSharingContext = createContext(null);

const ghostStorageKey = (userId, tripId) => `convoysync:ghost-mode:${userId}:${tripId}`;

function readGhostPreference(userId, tripId) {
  if (userId == null || tripId == null) return false;
  try {
    return localStorage.getItem(ghostStorageKey(userId, tripId)) === '1';
  } catch {
    return false;
  }
}

function writeGhostPreference(userId, tripId, enabled) {
  try {
    if (enabled) localStorage.setItem(ghostStorageKey(userId, tripId), '1');
    else localStorage.removeItem(ghostStorageKey(userId, tripId));
  } catch {
    /* private mode or full storage: the preference lasts for this session only */
  }
}

export function LocationSharingProvider({ children }) {
  const { user } = useContext(AuthContext);
  const queryClient = useQueryClient();
  const userId = user?.id ?? null;
  const [state, setState] = useState(() => ({ status: SHARING_STATUS.OFF, tripId: null, ghostMode: false }));
  const [ghostPrefs, setGhostPrefs] = useState({});
  const [clock, setClock] = useState(() => Date.now());
  const sessionRef = useRef(null);

  if (!sessionRef.current) {
    sessionRef.current = createLocationSharingSession({
      geolocation: typeof navigator === 'undefined' ? undefined : navigator.geolocation,
      submitPing: (tripId, ping) => submitTelemetry(tripId, ping),
      onChange: (next) => setState(next),
    });
  }
  const session = sessionRef.current;

  // Signing out or switching accounts ends sharing and forgets per-user state.
  useEffect(() => {
    setGhostPrefs({});
    return () => session.stop(SHARING_STATUS.OFF);
  }, [session, userId]);

  useEffect(() => () => session.stop(SHARING_STATUS.OFF), [session]);

  // When the server reports the trip ended, refresh it everywhere.
  useEffect(() => {
    if (state.status === SHARING_STATUS.ENDED && state.tripId != null && userId != null) {
      queryClient.invalidateQueries({ queryKey: ['trip', String(state.tripId), userId] });
      queryClient.invalidateQueries({ queryKey: ['myTrips', userId] });
    }
  }, [queryClient, state.status, state.tripId, userId]);

  const active = isSharingActive(state.status);

  // Re-evaluate fix freshness while sharing, and push a fresh ping on return.
  useEffect(() => {
    if (!active) return undefined;
    const timer = setInterval(() => setClock(Date.now()), 15_000);
    const resume = () => {
      if (document.visibilityState !== 'hidden') session.resume();
    };
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('online', resume);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('online', resume);
    };
  }, [active, session]);

  const ghostModeFor = useCallback((tripId) => {
    if (tripId == null) return false;
    const key = String(tripId);
    return Object.hasOwn(ghostPrefs, key) ? ghostPrefs[key] : readGhostPreference(userId, key);
  }, [ghostPrefs, userId]);

  const setGhostMode = useCallback((tripId, enabled) => {
    if (tripId == null || userId == null) return;
    const key = String(tripId);
    writeGhostPreference(userId, key, enabled);
    setGhostPrefs((prev) => ({ ...prev, [key]: Boolean(enabled) }));
    if (String(session.getState().tripId) === key) session.setGhostMode(enabled);
  }, [session, userId]);

  const startSharing = useCallback((tripId) => {
    if (userId == null || tripId == null) return false;
    return session.start(tripId, { ghostMode: ghostModeFor(tripId) });
  }, [ghostModeFor, session, userId]);

  const stopSharing = useCallback((reason = SHARING_STATUS.OFF) => session.stop(reason), [session]);

  const value = useMemo(() => {
    const fixIsStale = active && state.lastFix ? isFixStale(state.lastFix, clock) : false;
    return {
      ...state,
      isActive: active,
      fixIsStale,
      isSharingTrip: (tripId) => active && tripId != null && String(state.tripId) === String(tripId),
      statusFor: (tripId) => (tripId != null && String(state.tripId) === String(tripId) ? state.status : SHARING_STATUS.OFF),
      startSharing,
      stopSharing,
      ghostModeFor,
      setGhostMode,
    };
  }, [active, clock, ghostModeFor, setGhostMode, startSharing, state, stopSharing]);

  return <LocationSharingContext.Provider value={value}>{children}</LocationSharingContext.Provider>;
}

export function useLocationSharing() {
  const context = useContext(LocationSharingContext);
  if (!context) throw new Error('useLocationSharing must be used inside LocationSharingProvider');
  return context;
}
