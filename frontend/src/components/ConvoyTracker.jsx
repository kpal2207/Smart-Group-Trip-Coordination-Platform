import React, { useState, useEffect, useRef, useContext, useMemo } from 'react';
import { AuthContext } from '../context/AuthContext';
import { supabase } from '../utils/supabase';
import { submitTelemetry, getConvoyLocations } from '../api/telemetry';
import {
  calculateHaversineDistance,
  DEFAULT_CONVOY_LAG_THRESHOLD_KM,
  DEFAULT_CONVOY_REGROUP_THRESHOLD_KM,
  getMemberLocationStatus,
  isMemberSharingLive,
  getValidConvoyVehicles,
  selectConvoyLeader,
  evaluateConvoyAlertRegistry,
} from '../utils/geolocation';
import {
  generateConvoySimulationStep,
  filterTeardownMembers,
  processFetchedConvoyLocations,
  broadcastConvoySimulation,
  getEffectiveGpsTelemetry,
  createSimulationSessionId,
  SIMULATED_CAR_IDS,
} from '../utils/convoySimulator';
import { createGpsSubmissionThrottle, createGpsTelemetryPublisher } from '../utils/gpsTelemetry';
import {
  buildConvoyChannelConfig,
  buildConvoySimulationChannelConfig,
  getConvoyChannelTopic,
  getConvoySimulationChannelTopic,
} from '../utils/realtimeChannels';
import { useSosAlerts } from '../hooks/useSosAlerts';
import ConvoyMap from './ConvoyMap';
import SosSenderPanel from './SosSenderPanel';
import '../styles/convoy.css';

// Helper to render accessible status pill for convoy member cards
const renderMemberStatusPill = (member, clock) => {
  const status = getMemberLocationStatus(member, clock);
  if (status === 'hidden') {
    return <span className="member-status-pill pill-ghost" aria-label="Status: Ghost Mode">🔒 Ghost</span>;
  }
  if (status === 'stale') {
    return <span className="member-status-pill pill-stale" aria-label="Status: Stale">🟡 Stale</span>;
  }
  if (status === 'unavailable') {
    return <span className="member-status-pill pill-unavailable" aria-label="Status: Unavailable">⚪ Unavailable</span>;
  }
  return <span className="member-status-pill pill-fresh" aria-label="Status: Fresh">🟢 Fresh</span>;
};

const ConvoyTracker = ({
  tripId,
  tripTitle,
  isHost = false,
  onTelemetryUpdate,
  onSeparationAlert,
  onTripEnded,
  isEnded = false,
  tripStatus = 'active',
  realtimeEpoch = 1,
  destination = null,
  route = null,
  simulateTimeout = false,
  onToggleSimulateTimeout = null,
}) => {
  const { user } = useContext(AuthContext);
  const isTripEnded = Boolean(isEnded || tripStatus === 'ended');
  const isTripEndedRef = useRef(isTripEnded);
  isTripEndedRef.current = isTripEnded;

  // Real Convoy Members state: Map of user_id -> member location object
  const [members, setMembers] = useState([]);
  // Dedicated Simulation Vehicles state: isolated from real members
  const [simulatedMembers, setSimulatedMembers] = useState([]);
  const [isConnected, setIsConnected] = useState(false);

  // Active broadcasting state
  const [isBroadcasting, setIsBroadcasting] = useState(false);
  const [isSimulating, setIsSimulating] = useState(false);
  const [ghostMode, setGhostMode] = useState(false);
  const [simPhase, setSimPhase] = useState('auto'); // 'auto' | 'safe' | 'warning' | 'regroup'
  const [simStep, setSimStep] = useState(0);
  const [realGpsLocation, setRealGpsLocation] = useState(null);
  const sosState = useSosAlerts(tripId, { isTripEnded });
  // Live clock: re-evaluates ping aging every 5s without requiring page reload
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    if (isTripEnded) return;
    const timer = setInterval(() => {
      setClock(Date.now());
    }, 5000);
    return () => clearInterval(timer);
  }, [isTripEnded]);

  // Local current location state
  const [myLocation, setMyLocation] = useState({
    latitude: 15.2993,
    longitude: 74.1240,
    speed_kmh: 0,
    heading: 0,
  });

  // Simulation demo broadcasts go on their own member-writable channel; live GPS
  // is receive-only and published by the server.
  const channelRef = useRef(null);
  const simTimerRef = useRef(null);
  const geoWatchRef = useRef(null);
  const gpsWatchSessionRef = useRef(null);
  const gpsThrottleRef = useRef(null);
  gpsThrottleRef.current ??= createGpsSubmissionThrottle();
  const gpsPublisherRef = useRef(null);
  gpsPublisherRef.current ??= createGpsTelemetryPublisher();
  const simStepRef = useRef(0);
  const simPhaseRef = useRef('auto');
  const ghostModeRef = useRef(ghostMode);
  const isConnectedRef = useRef(false);
  const isSimulatingRef = useRef(false);
  const hasRealGpsFixRef = useRef(false);
  const realGpsLocationRef = useRef(null);
  const sessionIdRef = useRef(null);
  const fetchRequestIdRef = useRef(0);
  const fetchAbortControllerRef = useRef(null);
  const alertRegistryRef = useRef({});
  const membersRef = useRef([]);
  const hasMembersUpdateRef = useRef(false);

  membersRef.current = members;

  // Synchronize refs with state for timer interval closures
  useEffect(() => {
    ghostModeRef.current = ghostMode;
  }, [ghostMode]);

  useEffect(() => {
    simPhaseRef.current = simPhase;
  }, [simPhase]);

  const clearDeviceGpsWatch = () => {
    gpsThrottleRef.current.reset();
    gpsPublisherRef.current.invalidate();
    gpsWatchSessionRef.current = null;
    if (geoWatchRef.current !== null) {
      navigator.geolocation?.clearWatch(geoWatchRef.current);
      geoWatchRef.current = null;
    }
    hasRealGpsFixRef.current = false;
    realGpsLocationRef.current = null;
    setRealGpsLocation(null);
  };

  // Clean up all timers, tracking, and Realtime channels when trip ends or unmounts
  useEffect(() => {
    if (isTripEnded) {
      clearDeviceGpsWatch();
      setIsBroadcasting(false);

      if (simTimerRef.current) {
        clearInterval(simTimerRef.current);
        simTimerRef.current = null;
      }
      isSimulatingRef.current = false;
      setIsSimulating(false);
      sessionIdRef.current = null;
      alertRegistryRef.current = {};

      fetchRequestIdRef.current += 1;
      if (fetchAbortControllerRef.current) {
        try {
          fetchAbortControllerRef.current.abort();
        } catch (_) {}
        fetchAbortControllerRef.current = null;
      }

      if (channelRef.current && supabase) {
        try {
          supabase.removeChannel(channelRef.current);
        } catch (_) {}
        channelRef.current = null;
      }
      setIsConnected(false);
      isConnectedRef.current = false;
    }
  }, [isTripEnded]);

  // 1. Initial Load: Fetch latest convoy locations from backend
  const fetchLocations = async () => {
    if (isTripEnded) return;

    // Invalidate and abort any in-flight fetch request
    if (fetchAbortControllerRef.current) {
      try {
        fetchAbortControllerRef.current.abort();
      } catch (_) {}
      fetchAbortControllerRef.current = null;
    }

    const controller = new AbortController();
    fetchAbortControllerRef.current = controller;
    const thisRequestId = ++fetchRequestIdRef.current;

    try {
      const res = await getConvoyLocations(tripId);
      // Ignore if superseded or cancelled
      if (thisRequestId !== fetchRequestIdRef.current || controller.signal.aborted) {
        return;
      }
      hasMembersUpdateRef.current = true;
      setMembers((prev) =>
        processFetchedConvoyLocations(prev, res.data, {
          requestId: thisRequestId,
          currentRequestId: fetchRequestIdRef.current,
          isSimulating: isSimulatingRef.current,
        })
      );
    } catch (err) {
      if (err.name === 'AbortError' || err.name === 'CanceledError') {
        return;
      }
      console.warn('Failed to fetch initial convoy locations:', err);
    } finally {
      if (fetchAbortControllerRef.current === controller) {
        fetchAbortControllerRef.current = null;
      }
    }
  };

  // 2. Supabase Realtime Setup
  useEffect(() => {
    setIsBroadcasting(false);
    if (!tripId || isTripEnded || !supabase) return clearDeviceGpsWatch;

    fetchLocations();
    // Private channels admit only signed-in trip members (Realtime RLS policies).
    if (user?.id == null) return clearDeviceGpsWatch;

    // Live GPS: a private, receive-only channel. Pings are published by the
    // server after it stores them, so the sender's identity is always genuine.
    const liveChannel = supabase.channel(getConvoyChannelTopic(tripId, realtimeEpoch), buildConvoyChannelConfig());
    // Demo simulation: members broadcast synthetic vehicles on a separate channel.
    const channel = import.meta.env.DEV
      ? supabase.channel(getConvoySimulationChannelTopic(tripId), buildConvoySimulationChannelConfig())
      : null;

    channelRef.current = channel;

    // A. Server-published location pings from REAL members
    liveChannel.on('broadcast', { event: 'telemetry_ping' }, ({ payload }) => {
      if (!payload || payload.user_id == null) return;

      hasMembersUpdateRef.current = true;
      setMembers((prev) => {
        const existingIdx = prev.findIndex((m) => m.user_id === payload.user_id);
        const isGhost = Boolean(payload.is_ghost_mode);
        const updatedItem = {
          user_id: payload.user_id,
          name: payload.name || 'Convoy Member',
          latitude: isGhost ? null : payload.latitude,
          longitude: isGhost ? null : payload.longitude,
          speed_kmh: payload.speed_kmh || 0,
          heading: payload.heading ?? null,
          is_ghost_mode: isGhost,
          location_status: isGhost ? 'hidden' : 'fresh',
          is_simulated: false,
          recorded_at: payload.recorded_at || new Date().toISOString(),
        };

        if (existingIdx >= 0) {
          const next = [...prev];
          next[existingIdx] = { ...next[existingIdx], ...updatedItem };
          return next;
        }
        return [...prev, updatedItem];
      });
    });

    liveChannel.subscribe((status) => {
      const connected = status === 'SUBSCRIBED';
      setIsConnected(connected);
      // Catch up on anything missed while disconnected.
      if (connected) fetchLocations();
    });

    // B. Simulation pings: always treated as simulated, whatever the payload claims
    channel?.on('broadcast', { event: 'simulation_ping' }, ({ payload }) => {
      if (!payload || !payload.user_id) return;
      const simulatedId = String(payload.user_id);

      setSimulatedMembers((prev) => {
        const existingIdx = prev.findIndex((m) => m.user_id === simulatedId);
        const updatedItem = {
          user_id: simulatedId,
          id: simulatedId,
          name: `${payload.name || 'Vehicle'} (simulated)`,
          latitude: payload.is_ghost_mode ? null : payload.latitude,
          longitude: payload.is_ghost_mode ? null : payload.longitude,
          speed_kmh: payload.speed_kmh || 0,
          heading: payload.heading ?? null,
          is_ghost_mode: Boolean(payload.is_ghost_mode),
          location_status: payload.is_ghost_mode ? 'hidden' : 'fresh',
          session_id: payload.session_id || null,
          is_simulated: true,
          recorded_at: payload.recorded_at || new Date().toISOString(),
        };

        if (existingIdx >= 0) {
          const next = [...prev];
          next[existingIdx] = { ...next[existingIdx], ...updatedItem };
          return next;
        }
        return [...prev, updatedItem];
      });
    });

    // C. Simulation teardown purges that session's synthetic vehicles
    channel?.on('broadcast', { event: 'simulation_teardown' }, ({ payload }) => {
      const teardownData = payload || SIMULATED_CAR_IDS;
      setSimulatedMembers((prev) => filterTeardownMembers(prev, teardownData));
    });

    channel?.subscribe((status) => {
      isConnectedRef.current = status === 'SUBSCRIBED';
    });

    return () => {
      isConnectedRef.current = false;
      if (fetchAbortControllerRef.current) {
        try {
          fetchAbortControllerRef.current.abort();
        } catch (_) {}
        fetchAbortControllerRef.current = null;
      }
      clearDeviceGpsWatch();
      if (channelRef.current === channel) channelRef.current = null;
      if (channel) supabase.removeChannel(channel);
      supabase.removeChannel(liveChannel);
      if (simTimerRef.current) clearInterval(simTimerRef.current);
    };
  }, [tripId, user?.id, isTripEnded, realtimeEpoch]);

  const emitTelemetryPing = (pingData) => {
    if (isTripEndedRef.current || !gpsWatchSessionRef.current) return;

    // The server stores the ping and relays it to members; nothing is broadcast from here.
    return gpsPublisherRef.current.publish({
      persist: () => submitTelemetry(tripId, pingData),
      canBroadcast: () => false,
      broadcast: () => {},
      onPersistenceError: (err) => {
        const status = err?.response?.status;
        const detail = String(err?.response?.data?.detail || '').toLowerCase();
        if (status === 409 || (status === 400 && detail.includes('ended'))) {
          // Stop GPS while the trip details reload from the server.
          clearDeviceGpsWatch();
          setIsBroadcasting(false);
          onTripEnded?.();
          return;
        }
        console.warn('Backend telemetry persistence failed (offline/mock):', err);
      },
    });
  };

  // 4. Start / Stop Real Device GPS Broadcasting
  const toggleDeviceGPS = () => {
    if (isTripEnded) return;

    if (gpsWatchSessionRef.current) {
      clearDeviceGpsWatch();
      setIsBroadcasting(false);
    } else {
      if (!navigator.geolocation) {
        alert('Geolocation is not supported by your browser.');
        return;
      }
      if (import.meta.env.DEV && isSimulating) stopSimulation();

      const watchSession = {};
      gpsWatchSessionRef.current = watchSession;
      setIsBroadcasting(true);
      geoWatchRef.current = navigator.geolocation.watchPosition(
        (pos) => {
          if (gpsWatchSessionRef.current !== watchSession || isTripEndedRef.current) return;
          const currentGhost = ghostModeRef.current;
          const speedKmh = pos.coords.speed != null ? Math.max(0, pos.coords.speed * 3.6) : null;
          const pingData = {
            latitude: Number(pos.coords.latitude.toFixed(6)),
            longitude: Number(pos.coords.longitude.toFixed(6)),
            speed_kmh: speedKmh == null ? 0 : Number(speedKmh.toFixed(1)),
            heading: pos.coords.heading ? Number(pos.coords.heading.toFixed(1)) : 90.0,
            is_ghost_mode: currentGhost,
            recorded_at: new Date().toISOString(),
          };
          hasRealGpsFixRef.current = true;
          realGpsLocationRef.current = pingData;
          setRealGpsLocation(pingData);
          setMyLocation(pingData);
          if (gpsThrottleRef.current.shouldSubmit(speedKmh)) emitTelemetryPing(pingData);
        },
        (err) => {
          if (gpsWatchSessionRef.current !== watchSession) return;
          console.error('GPS Watch error:', err);
          clearDeviceGpsWatch();
          setIsBroadcasting(false);
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
      );
    }
  };

  // 5. 4-Car Convoy Highway Simulation (Sprint 2 Issue #3)
  const executeSimulationStep = (stepNumber, forcedPhaseVal, forcedSessionId) => {
    const currentSessionId = forcedSessionId || sessionIdRef.current;
    const activePhase = forcedPhaseVal !== undefined
      ? forcedPhaseVal
      : (simPhaseRef.current === 'auto' ? null : simPhaseRef.current);

    const stepResult = generateConvoySimulationStep(stepNumber, {
      forcedPhase: activePhase,
      ghostMode: ghostModeRef.current,
      sessionId: currentSessionId,
    });

    // Isolate simulated vehicles in simulatedMembers state (never touch real members!)
    setSimulatedMembers((prev) => {
      const otherSessions = prev.filter((v) => v.session_id !== currentSessionId);
      return [...otherSessions, ...stepResult.vehicles];
    });

    if (stepResult.leadVehicle && stepResult.leadVehicle.latitude != null) {
      setMyLocation({
        latitude: stepResult.leadVehicle.latitude,
        longitude: stepResult.leadVehicle.longitude,
        speed_kmh: stepResult.leadVehicle.speed_kmh,
        heading: stepResult.leadVehicle.heading,
      });
    }

    // Broadcast over Supabase Realtime via distinct simulation event
    broadcastConvoySimulation(channelRef.current, stepResult, isConnectedRef.current);

    // Dispatch custom DOM event for Jay's Leaflet map integration
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('convoy:telemetry_update', {
          detail: {
            tripId,
            sessionId: currentSessionId,
            session_id: currentSessionId,
            vehicles: stepResult.vehicles,
            leadVehicle: stepResult.leadVehicle,
            laggingVehicles: stepResult.laggingVehicles,
            step: stepResult.step,
            stepIndex: stepResult.step,
            phaseName: stepResult.phaseName,
            isWarningActive: stepResult.isWarningActive,
            car4LagKm: stepResult.car4LagKm,
          },
        })
      );
    }

    // Direct callback prop support for Jay's Leaflet map component
    if (typeof onTelemetryUpdate === 'function') {
      onTelemetryUpdate(stepResult.vehicles);
    }

    return stepResult;
  };

  const toggleSimulation = () => {
    if (!import.meta.env.DEV || isTripEnded) return;

    if (isSimulating) {
      stopSimulation();
    } else {
      if (gpsWatchSessionRef.current) {
        clearDeviceGpsWatch();
        setIsBroadcasting(false);
      }

      // Invalidate in-flight fetch requests so stale API responses cannot overwrite simulator state
      fetchRequestIdRef.current += 1;
      if (fetchAbortControllerRef.current) {
        try {
          fetchAbortControllerRef.current.abort();
        } catch (_) {}
        fetchAbortControllerRef.current = null;
      }

      const newSessionId = createSimulationSessionId();
      sessionIdRef.current = newSessionId;
      isSimulatingRef.current = true;
      setIsSimulating(true);
      simStepRef.current = 0;
      setSimStep(0);

      // Execute step 0 immediately with the new session ID
      executeSimulationStep(0, undefined, newSessionId);

      simTimerRef.current = setInterval(() => {
        simStepRef.current += 1;
        setSimStep(simStepRef.current);
        executeSimulationStep(simStepRef.current, undefined, sessionIdRef.current);
      }, 3000);
    }
  };

  const stopSimulation = () => {
    if (simTimerRef.current) {
      clearInterval(simTimerRef.current);
      simTimerRef.current = null;
    }
    const currentSessionId = sessionIdRef.current;
    isSimulatingRef.current = false;
    setIsSimulating(false);
    setSimPhase('auto');
    simPhaseRef.current = 'auto';

    // Broadcast simulation teardown so all connected clients clean up this specific session's synthetic vehicles
    if (channelRef.current && isConnectedRef.current) {
      channelRef.current.send({
        type: 'broadcast',
        event: 'simulation_teardown',
        payload: {
          session_id: currentSessionId,
          simulated_ids: [1, 2, 3, 4].map((num) =>
            currentSessionId ? `${currentSessionId}-car-${num}` : `sim-car-${num}`
          ),
          stopped_at: new Date().toISOString(),
        },
      });
    }

    // Remove ONLY the specific synthetic session's vehicles from simulatedMembers
    setSimulatedMembers((prev) =>
      filterTeardownMembers(prev, {
        session_id: currentSessionId,
        simulated_ids: [1, 2, 3, 4].map((num) =>
          currentSessionId ? `${currentSessionId}-car-${num}` : `sim-car-${num}`
        ),
      })
    );
    sessionIdRef.current = null;
    alertRegistryRef.current = {};

    if (typeof onTelemetryUpdate === 'function') {
      onTelemetryUpdate(hasMembersUpdateRef.current ? membersRef.current : null);
    }

    // Invalidate in-flight requests before fetching fresh locations
    fetchRequestIdRef.current += 1;
    if (fetchAbortControllerRef.current) {
      try {
        fetchAbortControllerRef.current.abort();
      } catch (_) {}
      fetchAbortControllerRef.current = null;
    }

    // Reset myLocation back to real GPS fix if available, or default coordinates
    if (hasRealGpsFixRef.current && realGpsLocationRef.current) {
      setMyLocation(realGpsLocationRef.current);
    } else {
      setMyLocation({
        latitude: 15.2993,
        longitude: 74.1240,
        speed_kmh: 0,
        heading: 0,
      });
    }

    // Restore real trip convoy locations (real members remained untouched in members state!)
    fetchLocations();
  };

  const handlePhaseChange = (phase) => {
    setSimPhase(phase);
    simPhaseRef.current = phase;
    if (isSimulating) {
      executeSimulationStep(simStepRef.current, phase === 'auto' ? null : phase, sessionIdRef.current);
    }
  };

  // 6. Active Vehicles to display: keep real convoy members and simulated vehicles completely separated in state
  const liveMemberCount = members.filter((member) => isMemberSharingLive(member, clock)).length;

  const displayedMembers = useMemo(() => {
    if (isSimulating) {
      const activeSession = sessionIdRef.current;
      if (activeSession) {
        return simulatedMembers.filter((v) => v.session_id === activeSession);
      }
      return simulatedMembers;
    }
    return members;
  }, [isSimulating, simulatedMembers, members]);

  // Lag calculations use only fresh or stale positions.
  const { leader, laggingMembers, validVehicles } = useMemo(() => {
    // Limit validVehicles strictly to members with valid coordinates and 'fresh' or 'stale' status
    // Drops 'unavailable' (>300s expired) and 'hidden' (ghost) members from radar, centroid, and lag alerts
    const valid = getValidConvoyVehicles(displayedMembers, clock);

    if (valid.length === 0) {
      return { leader: null, laggingMembers: [], validVehicles: [] };
    }

    const lead = selectConvoyLeader(valid);

    // Compute lag for each vehicle relative to the leader
    const lagging = [];
    valid.forEach((veh) => {
      if (veh.user_id !== lead.user_id) {
        const distKm = calculateHaversineDistance(
          { latitude: lead.latitude, longitude: lead.longitude },
          { latitude: veh.latitude, longitude: veh.longitude }
        );
        veh.distance_to_leader_km = Number(distKm.toFixed(2));
        if (distKm > DEFAULT_CONVOY_LAG_THRESHOLD_KM) {
          lagging.push({ ...veh, lag_distance_km: Number(distKm.toFixed(2)) });
        }
      } else {
        veh.distance_to_leader_km = 0;
      }
    });

    return {
      leader: lead,
      laggingMembers: lagging,
      validVehicles: valid,
    };
  }, [displayedMembers, clock]);

  // Emit alert notifications only when a vehicle newly crosses the 2.0 km separation threshold.
  // Kept strictly inside useEffect so side effects, ref updates, and event dispatching never occur during render or useMemo.
  useEffect(() => {
    if (isTripEnded || !validVehicles || validVehicles.length === 0 || !leader) return;

    const alertEvaluation = evaluateConvoyAlertRegistry(
      alertRegistryRef.current,
      validVehicles,
      leader
    );
    alertRegistryRef.current = alertEvaluation.registry;

    if (alertEvaluation.emittedAlerts && alertEvaluation.emittedAlerts.length > 0) {
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('convoy:separation_alert', {
            detail: {
              tripId,
              alerts: alertEvaluation.emittedAlerts,
            },
          })
        );
      }
      if (typeof onSeparationAlert === 'function') {
        onSeparationAlert(alertEvaluation.emittedAlerts);
      }
    }
  }, [validVehicles, leader, tripId, onSeparationAlert, isTripEnded]);

  const mapMembers = useMemo(() => displayedMembers.map((member) => {
    const status = getMemberLocationStatus(member, clock);
    if (status === 'unavailable') {
      return { ...member, latitude: null, longitude: null, location_status: status };
    }
    return status === member.location_status ? member : { ...member, location_status: status };
  }), [displayedMembers, clock]);

  useEffect(() => {
    if (!isSimulating && hasMembersUpdateRef.current && typeof onTelemetryUpdate === 'function') {
      onTelemetryUpdate(members);
    }
  }, [members, isSimulating, onTelemetryUpdate]);

  return (
    <div className="convoy-tracker-container">
      {/* Header Bar */}
      <div className="convoy-header">
        <div className="convoy-title-group">
          <h2>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="var(--color-accent-text)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <polygon points="12 2 19 21 12 17 5 21 12 2" />
            </svg>
            Live Convoy Radar
          </h2>
          <p className="convoy-sub">
            Real-time GPS coordination & lag safety for {tripTitle || 'this trip'}
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <span className={`convoy-status-pill ${isConnected ? '' : 'offline'}`}>
            <span className={isConnected ? 'pulse-dot-green' : ''} />
            {isConnected ? 'Live updates on' : 'Connecting to live updates…'}
          </span>
          <span style={{ fontSize: '0.82rem', color: 'var(--color-text-3)' }}>
            {liveMemberCount} sharing live
          </span>
        </div>
      </div>

      {/* Active SOS Alert Banner (Supabase Realtime + TanStack Query) */}
      {sosState.activeAlerts.length > 0 && (
        <div className="sos-alert-banner" role="alert" data-testid="sos-alert-banner">
          <div className="sos-alert-banner-header">
            <span className="sos-alert-banner-badge">EMERGENCY SOS</span>
            <strong>
              {sosState.activeAlerts.length === 1
                ? '1 Active SOS Alert in Convoy'
                : `${sosState.activeAlerts.length} Active SOS Alerts in Convoy`}
            </strong>
          </div>

          {sosState.actionError && (
            <div className="sos-feedback-pill is-error" role="alert">
              {sosState.actionError}
            </div>
          )}

          <div className="sos-alert-banner-list">
            {sosState.activeAlerts.map((alert) => {
              const isResolving = sosState.resolvingId === alert.id;
              const memberLabel = alert.user_name || (alert.user_id != null ? `Member #${alert.user_id}` : 'Trip Member');
              const hasCoords = alert.latitude != null && alert.longitude != null;
              return (
                <div key={alert.id} className="sos-alert-banner-item" data-testid={`sos-banner-item-${alert.id}`}>
                  <div className="sos-alert-banner-info">
                    <div className="sos-alert-banner-meta">
                      <strong>{memberLabel}</strong>
                      <span className="sos-alert-status-pill">{String(alert.status || 'active').toUpperCase()}</span>
                      {alert.created_at && (
                        <span className="sos-alert-time">
                          {new Date(alert.created_at).toLocaleTimeString()}
                        </span>
                      )}
                    </div>
                    <div className="sos-alert-banner-msg">
                      {alert.message || 'Emergency assistance requested immediately.'}
                    </div>
                    {hasCoords && (
                      <div className="sos-alert-banner-coords">
                        GPS: {Number(alert.latitude).toFixed(4)}, {Number(alert.longitude).toFixed(4)}
                      </div>
                    )}
                  </div>

                  {isHost && (
                    <button
                      type="button"
                      className="sos-banner-resolve-btn"
                      disabled={isResolving}
                      onClick={() => sosState.resolveAlert(alert.id)}
                      data-testid={`sos-resolve-btn-${alert.id}`}
                    >
                      {isResolving ? 'Resolving...' : 'Resolve SOS'}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Convoy Lag Alert Banner (Appears if someone falls > 2.0 km behind) */}
      {laggingMembers.length > 0 && (
        <div className="convoy-lag-alert-banner" data-testid="convoy-lag-alert-banner">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="var(--color-danger)" strokeWidth="2.5">
            <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
            <line x1="12" y1="9" x2="12" y2="13" />
            <line x1="12" y1="17" x2="12.01" y2="17" />
          </svg>
          <div>
            <div className="convoy-lag-alert-title">
              CONVOY SEPARATION WARNING ({DEFAULT_CONVOY_LAG_THRESHOLD_KM} km threshold exceeded)
            </div>
            <div className="convoy-lag-alert-desc">
              {laggingMembers.map((m) => `${m.name} is ${m.lag_distance_km} km behind the lead vehicle`).join('; ')}.
              Please consider slowing down to regroup.
            </div>
          </div>
        </div>
      )}

      {/* Informative Ended Trip Banner */}
      {isTripEnded && (
        <div
          className="convoy-ended-notice"
          role="status"
          style={{
            background: 'rgba(239, 68, 68, 0.12)',
            border: '1px solid rgba(239, 68, 68, 0.35)',
            borderRadius: '8px',
            padding: '12px 16px',
            marginBottom: '16px',
            display: 'flex',
            alignItems: 'center',
            gap: '12px',
            color: 'var(--color-danger)',
          }}
        >
          <span style={{ fontSize: '1.25rem' }}>🏁</span>
          <div>
            <strong style={{ display: 'block', fontSize: '0.95rem' }}>Trip Concluded</strong>
            <span style={{ fontSize: '0.85rem', color: 'var(--color-text-2)' }}>
              This trip has ended. Live location sharing has ended.
            </span>
          </div>
        </div>
      )}

      {/* Main Body: Live Map + Convoy Member Roster */}
      <div className="convoy-body-grid">
        {/* Leaflet uses the tracker clock to remove expired positions. */}
        <div className="radar-display-panel convoy-map-panel">
          <ConvoyMap
            members={mapMembers}
            leaderId={leader?.user_id}
            destination={destination}
            route={route}
            sosAlerts={sosState.activeAlerts}
            simulateTimeout={simulateTimeout}
            onToggleSimulateTimeout={onToggleSimulateTimeout}
          />
        </div>

        {/* Convoy Roster & Metrics Feed */}
        <div className="convoy-roster-panel">
          <div className="convoy-roster-header">
            <span>Enrolled Vehicles ({displayedMembers.length})</span>
            <span style={{ fontSize: '0.8rem', color: 'var(--color-accent-text)' }}>
              Lead Speed: {leader?.speed_kmh || 0} km/h
            </span>
          </div>

          <div style={{ overflowY: 'auto', maxHeight: '310px' }}>
            {displayedMembers.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '30px 10px', color: 'var(--color-text-3)', fontSize: '0.88rem' }}>
                No live locations yet. Select <strong>Share GPS</strong> to show your position.
              </div>
            ) : (
              displayedMembers.map((member) => {
                const isLeader = leader && leader.user_id === member.user_id;
                const isLagging = member.distance_to_leader_km > DEFAULT_CONVOY_LAG_THRESHOLD_KM;
                const isOnline = isMemberSharingLive(member, clock);

                return (
                  <div
                    key={member.user_id}
                    className={`convoy-member-card ${isLeader ? 'is-leader' : ''} ${isLagging ? 'is-lagging' : ''}`}
                  >
                    <div className="member-top-row">
                      <div className="member-name-tag">
                        <span
                          style={{
                            width: '8px',
                            height: '8px',
                            borderRadius: '50%',
                            background: isOnline || isSimulating ? 'var(--color-live)' : 'var(--color-text-3)',
                            display: 'inline-block',
                          }}
                          title={isOnline ? 'Sharing location live' : 'Not sharing right now'}
                        />
                        {member.name}
                        {isLeader && <span style={{ color: 'var(--color-accent-text)', fontSize: '0.75rem' }}>(Lead Vehicle)</span>}
                        {renderMemberStatusPill(member, clock)}
                      </div>
                      <div className="member-speed-badge">
                        {member.speed_kmh != null ? `${member.speed_kmh} km/h` : '0 km/h'}
                      </div>
                    </div>

                    <div className="member-metrics-row">
                      <div>
                        GPS:{' '}
                        <span className="metric-highlight">
                          {member.latitude != null && member.longitude != null
                            ? `${member.latitude.toFixed(4)}, ${member.longitude.toFixed(4)}`
                            : 'Masked / Hidden'}
                        </span>
                      </div>
                      <div>
                        Lag:{' '}
                        <span
                          className="metric-highlight"
                          style={{ color: isLagging ? 'var(--color-danger)' : 'var(--color-text)' }}
                        >
                          {isLeader ? 'Lead (0 km)' : `${member.distance_to_leader_km || 0} km`}
                        </span>
                      </div>
                      {member.heading != null && (
                        <div>
                          Heading: <span className="metric-highlight">{member.heading}°</span>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Control Actions Bar */}
      <div className="convoy-controls-grid">
        {/* Device GPS Toggle */}
        <div className="convoy-control-card">
          <div>
            <div style={{ fontWeight: 600, fontSize: '0.88rem' }}>Device GPS</div>
            <div style={{ fontSize: '0.75rem', color: 'var(--color-text-3)' }}>Broadcast your real location</div>
          </div>
          <button
            type="button"
            onClick={toggleDeviceGPS}
            disabled={isTripEnded}
            className={`convoy-btn ${isBroadcasting ? 'convoy-btn-danger' : 'convoy-btn-primary'}`}
            style={isTripEnded ? { opacity: 0.5, cursor: 'not-allowed' } : {}}
            title={isTripEnded ? 'Trip has ended' : ''}
          >
            {isBroadcasting ? 'Stop GPS' : 'Share GPS'}
          </button>
        </div>

        {import.meta.env.DEV && (
          <div className="convoy-control-card">
            <div>
              <div style={{ fontWeight: 600, fontSize: '0.88rem' }}>Highway Simulation</div>
              <div style={{ fontSize: '0.75rem', color: 'var(--color-text-3)' }}>
                {isSimulating ? `Active (Step ${(simStep % 30) + 1}/30)` : '4-Vehicle NH66 Drive'}
              </div>
            </div>
            <button
              type="button"
              onClick={toggleSimulation}
              disabled={isTripEnded}
              className={`convoy-btn ${isSimulating ? 'convoy-btn-danger' : 'convoy-btn-secondary'}`}
              style={isTripEnded ? { opacity: 0.5, cursor: 'not-allowed' } : {}}
              title={isTripEnded ? 'Trip has ended' : ''}
            >
              {isSimulating ? 'Stop Sim' : 'Simulate Drive'}
            </button>
          </div>
        )}

        {/* Ghost Mode Privacy Toggle */}
        <div className="convoy-control-card">
          <div>
            <div style={{ fontWeight: 600, fontSize: '0.88rem' }}>Ghost Mode</div>
            <div style={{ fontSize: '0.75rem', color: 'var(--color-text-3)' }}>Hide exact coordinates</div>
          </div>
          <label style={{ display: 'inline-flex', alignItems: 'center', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={ghostMode}
              onChange={(e) => {
                const next = e.target.checked;
                setGhostMode(next);
                ghostModeRef.current = next;
                gpsPublisherRef.current.invalidate();
                if (import.meta.env.DEV && isSimulating) {
                  executeSimulationStep(simStepRef.current, undefined, sessionIdRef.current);
                } else {
                  const telemetryToEmit = getEffectiveGpsTelemetry(
                    isBroadcasting,
                    hasRealGpsFixRef.current,
                    realGpsLocationRef.current,
                    next
                  );
                  if (telemetryToEmit) {
                    gpsThrottleRef.current.shouldSubmit(telemetryToEmit.speed_kmh, { immediate: true });
                    emitTelemetryPing(telemetryToEmit);
                  }
                }
              }}
              style={{ cursor: 'pointer', width: '18px', height: '18px' }}
            />
          </label>
        </div>
      </div>

      {/* Simulation Scenario Controller Bar */}
      {import.meta.env.DEV && isSimulating && (
        <div className="convoy-sim-scenario-bar" data-testid="sim-scenario-bar">
          <div className="convoy-sim-scenario-info">
            <span className="sim-badge">4-CAR SIMULATOR</span>
            <span className="sim-route-text">Route: NH66 Goa • Step {(simStep % 30) + 1} of 30</span>
          </div>
          <div className="convoy-sim-scenario-buttons">
            <button
              type="button"
              className={`sim-phase-btn ${simPhase === 'auto' ? 'active' : ''}`}
              onClick={() => handlePhaseChange('auto')}
            >
              Auto Highway Loop
            </button>
            <button
              type="button"
              className={`sim-phase-btn ${simPhase === 'safe' ? 'active' : ''}`}
              onClick={() => handlePhaseChange('safe')}
            >
              Safe Pack (&lt;0.6 km)
            </button>
            <button
              type="button"
              className={`sim-phase-btn ${simPhase === 'warning' ? 'active' : ''}`}
              onClick={() => handlePhaseChange('warning')}
            >
              Trigger Lag (&gt;2.0 km)
            </button>
            <button
              type="button"
              className={`sim-phase-btn ${simPhase === 'regroup' ? 'active' : ''}`}
              onClick={() => handlePhaseChange('regroup')}
            >
              Regroup (&lt;1.5 km)
            </button>
          </div>
        </div>
      )}

      {/* Sprint 4 Emergency SOS Dispatch Panel */}
      {!isTripEnded && (
        <SosSenderPanel
          tripId={tripId}
          tripTitle={tripTitle}
          currentUser={user}
          isHost={isHost}
          realGpsLocation={realGpsLocation}
          sharedSosState={sosState}
        />
      )}

      {/* Telemetry Status Legend (Sprint 2 - Issue #4) */}
      <div className="convoy-status-legend" role="region" aria-label="Convoy Telemetry Status Legend">
        <div className="status-legend-title">Location Status Legend:</div>
        <div className="status-legend-items">
          <div className="status-legend-badge badge-fresh" title="Ping recorded within the last 60 seconds">
            <span className="dot dot-fresh" aria-hidden="true" />
            <span>Fresh (≤ 60s)</span>
          </div>
          <div className="status-legend-badge badge-stale" title="Ping recorded between 1 and 5 minutes ago">
            <span className="dot dot-stale" aria-hidden="true" />
            <span>Stale (1–5m)</span>
          </div>
          <div className="status-legend-badge badge-unavailable" title="No ping received in over 5 minutes or offline">
            <span className="dot dot-unavailable" aria-hidden="true" />
            <span>Unavailable (&gt; 5m)</span>
          </div>
          <div className="status-legend-badge badge-ghost" title="Privacy mode: coordinates are masked to null">
            <span className="dot dot-ghost" aria-hidden="true" />
            <span>Ghost Mode (Hidden)</span>
          </div>
        </div>
      </div>

    </div>
  );
};

export default ConvoyTracker;