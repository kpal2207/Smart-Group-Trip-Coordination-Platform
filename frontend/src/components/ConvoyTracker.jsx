import React, { useState, useEffect, useRef, useContext, useMemo } from 'react';
import { EyeOff, MapPin, Radio, TriangleAlert, Flag } from 'lucide-react';
import { AuthContext } from '../context/AuthContext';
import { useLocationSharing } from '../context/LocationSharingContext';
import { supabase } from '../utils/supabase';
import { getConvoyLocations } from '../api/telemetry';
import {
  calculateHaversineDistance,
  DEFAULT_CONVOY_LAG_THRESHOLD_KM,
  getMemberLocationStatus,
  isMemberSharingLive,
  getValidConvoyVehicles,
  selectConvoyLeader,
  evaluateConvoyAlertRegistry,
} from '../utils/geolocation';
import {
  generateConvoySimulationStep,
  processFetchedConvoyLocations,
  createSimulationSessionId,
} from '../utils/convoySimulator';
import { SHARING_STATUS } from '../utils/locationSharingSession';
import { buildConvoyChannelConfig, getConvoyChannelTopic } from '../utils/realtimeChannels';
import { useSosAlerts } from '../hooks/useSosAlerts';
import Switch from './ui/Switch';
import ConvoyMap from './ConvoyMap';
import SosSenderPanel from './SosSenderPanel';
import '../styles/convoy.css';

/**
 * The highway simulation is a development tool. It runs only in development
 * builds, only inside this browser, and never touches Realtime or the API, so
 * it cannot put synthetic vehicles in front of real trip members.
 */
const SIMULATION_ENABLED = import.meta.env.DEV;

const STATUS_PILL = {
  hidden: { className: 'pill-ghost', label: 'Ghost' },
  stale: { className: 'pill-stale', label: 'Stale' },
  unavailable: { className: 'pill-unavailable', label: 'Offline' },
  fresh: { className: 'pill-fresh', label: 'Live' },
};

const renderMemberStatusPill = (member, clock) => {
  const status = getMemberLocationStatus(member, clock);
  const pill = STATUS_PILL[status] || STATUS_PILL.fresh;
  return <span className={`member-status-pill ${pill.className}`} aria-label={`Status: ${pill.label}`}>{pill.label}</span>;
};

/** Short, honest wording for the Share-location switch. */
export function describeSharingStatus(status, { fixIsStale = false, syncError = false } = {}) {
  switch (status) {
    case SHARING_STATUS.STARTING: return { tone: 'pending', text: 'Finding your position…' };
    case SHARING_STATUS.LIVE:
      if (syncError) return { tone: 'warning', text: 'Sharing — retrying upload' };
      if (fixIsStale) return { tone: 'warning', text: 'Sharing — waiting for a new fix' };
      return { tone: 'live', text: 'Sharing live' };
    case SHARING_STATUS.WEAK: return { tone: 'warning', text: 'Weak GPS signal — still trying' };
    case SHARING_STATUS.DENIED: return { tone: 'danger', text: 'Location permission blocked' };
    case SHARING_STATUS.UNSUPPORTED: return { tone: 'danger', text: 'Not supported on this device' };
    case SHARING_STATUS.ENDED: return { tone: 'muted', text: 'Stopped — the trip has ended' };
    case SHARING_STATUS.REVOKED: return { tone: 'danger', text: 'Stopped — no longer a trip member' };
    default: return { tone: 'muted', text: 'Off' };
  }
}

const ConvoyTracker = ({
  tripId,
  tripTitle,
  isHost = false,
  onTelemetryUpdate,
  onSeparationAlert,
  isEnded = false,
  tripStatus = 'active',
  realtimeEpoch = 1,
  destination = null,
  route = null,
  simulateTimeout = false,
  onToggleSimulateTimeout = null,
}) => {
  const { user } = useContext(AuthContext);
  const sharing = useLocationSharing();
  const isTripEnded = Boolean(isEnded || tripStatus === 'ended');

  const [members, setMembers] = useState([]);
  const [simulatedMembers, setSimulatedMembers] = useState([]);
  const [isConnected, setIsConnected] = useState(false);
  const [isSimulating, setIsSimulating] = useState(false);
  const [simPhase, setSimPhase] = useState('auto');
  const [simStep, setSimStep] = useState(0);
  const sosState = useSosAlerts(tripId, { isTripEnded });

  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    if (isTripEnded) return undefined;
    const timer = setInterval(() => setClock(Date.now()), 5000);
    return () => clearInterval(timer);
  }, [isTripEnded]);

  const isSharingHere = sharing.isSharingTrip(tripId);
  const sharingStatus = sharing.statusFor(tripId);
  const ghostMode = sharing.ghostModeFor(tripId);
  const realGpsLocation = isSharingHere && sharing.lastFix && !sharing.fixIsStale ? sharing.lastFix : null;

  const simTimerRef = useRef(null);
  const simStepRef = useRef(0);
  const simPhaseRef = useRef('auto');
  const ghostModeRef = useRef(ghostMode);
  ghostModeRef.current = ghostMode;
  const isSimulatingRef = useRef(false);
  const sessionIdRef = useRef(null);
  const fetchRequestIdRef = useRef(0);
  const fetchAbortControllerRef = useRef(null);
  const alertRegistryRef = useRef({});
  const membersRef = useRef([]);
  const hasMembersUpdateRef = useRef(false);
  membersRef.current = members;

  const stopSimulationTimer = () => {
    if (simTimerRef.current) {
      clearInterval(simTimerRef.current);
      simTimerRef.current = null;
    }
  };

  // The host ended the trip: the provider stops sharing for this trip.
  useEffect(() => {
    if (isTripEnded && sharing.isSharingTrip(tripId)) sharing.stopSharing(SHARING_STATUS.ENDED);
  }, [isTripEnded, sharing, tripId]);

  useEffect(() => {
    if (!isTripEnded) return;
    stopSimulationTimer();
    isSimulatingRef.current = false;
    setIsSimulating(false);
    setSimulatedMembers([]);
    sessionIdRef.current = null;
    alertRegistryRef.current = {};
  }, [isTripEnded]);

  useEffect(() => stopSimulationTimer, []);

  const fetchLocations = async () => {
    if (isTripEnded) return;
    fetchAbortControllerRef.current?.abort?.();
    const controller = new AbortController();
    fetchAbortControllerRef.current = controller;
    const thisRequestId = ++fetchRequestIdRef.current;
    try {
      const res = await getConvoyLocations(tripId, { signal: controller.signal });
      if (thisRequestId !== fetchRequestIdRef.current || controller.signal.aborted) return;
      hasMembersUpdateRef.current = true;
      setMembers((prev) =>
        processFetchedConvoyLocations(prev, res.data, {
          requestId: thisRequestId,
          currentRequestId: fetchRequestIdRef.current,
          isSimulating: isSimulatingRef.current,
        })
      );
    } catch (err) {
      if (err.name === 'AbortError' || err.name === 'CanceledError') return;
      console.warn('Failed to fetch convoy locations:', err);
    } finally {
      if (fetchAbortControllerRef.current === controller) fetchAbortControllerRef.current = null;
    }
  };

  // Receive-only private channel; the server publishes every stored ping here.
  useEffect(() => {
    setIsConnected(false);
    if (!tripId || isTripEnded) return undefined;
    fetchLocations();
    if (!supabase || user?.id == null) return undefined;

    const liveChannel = supabase.channel(getConvoyChannelTopic(tripId, realtimeEpoch), buildConvoyChannelConfig());
    liveChannel.on('broadcast', { event: 'telemetry_ping' }, ({ payload }) => {
      if (!payload || payload.user_id == null) return;
      hasMembersUpdateRef.current = true;
      setMembers((prev) => {
        const isGhost = Boolean(payload.is_ghost_mode);
        const updatedItem = {
          user_id: payload.user_id,
          name: payload.name || 'Convoy member',
          latitude: isGhost ? null : payload.latitude,
          longitude: isGhost ? null : payload.longitude,
          speed_kmh: payload.speed_kmh || 0,
          heading: payload.heading ?? null,
          is_ghost_mode: isGhost,
          location_status: isGhost ? 'hidden' : 'fresh',
          is_simulated: false,
          recorded_at: payload.recorded_at || new Date().toISOString(),
        };
        const index = prev.findIndex((m) => m.user_id === payload.user_id);
        if (index < 0) return [...prev, updatedItem];
        const next = [...prev];
        next[index] = { ...next[index], ...updatedItem };
        return next;
      });
    });
    liveChannel.subscribe((status) => {
      const connected = status === 'SUBSCRIBED';
      setIsConnected(connected);
      if (connected) fetchLocations(); // catch up after (re)connecting
    });

    return () => {
      fetchAbortControllerRef.current?.abort?.();
      fetchAbortControllerRef.current = null;
      supabase.removeChannel(liveChannel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tripId, user?.id, isTripEnded, realtimeEpoch]);

  // ---- Development-only local simulation ----------------------------------
  const executeSimulationStep = (stepNumber, forcedPhaseVal, sessionId = sessionIdRef.current) => {
    const activePhase = forcedPhaseVal !== undefined
      ? forcedPhaseVal
      : (simPhaseRef.current === 'auto' ? null : simPhaseRef.current);
    const stepResult = generateConvoySimulationStep(stepNumber, {
      forcedPhase: activePhase,
      ghostMode: ghostModeRef.current,
      sessionId,
    });
    setSimulatedMembers(stepResult.vehicles);
    if (typeof onTelemetryUpdate === 'function') onTelemetryUpdate(stepResult.vehicles);
    return stepResult;
  };

  const startSimulation = () => {
    if (!SIMULATION_ENABLED || isTripEnded || isSimulatingRef.current) return;
    fetchRequestIdRef.current += 1;
    const newSessionId = createSimulationSessionId();
    sessionIdRef.current = newSessionId;
    isSimulatingRef.current = true;
    setIsSimulating(true);
    simStepRef.current = 0;
    setSimStep(0);
    executeSimulationStep(0, undefined, newSessionId);
    simTimerRef.current = setInterval(() => {
      simStepRef.current += 1;
      setSimStep(simStepRef.current);
      executeSimulationStep(simStepRef.current);
    }, 3000);
  };

  const stopSimulation = () => {
    stopSimulationTimer();
    isSimulatingRef.current = false;
    setIsSimulating(false);
    setSimPhase('auto');
    simPhaseRef.current = 'auto';
    setSimulatedMembers([]);
    sessionIdRef.current = null;
    alertRegistryRef.current = {};
    if (typeof onTelemetryUpdate === 'function') {
      onTelemetryUpdate(hasMembersUpdateRef.current ? membersRef.current : null);
    }
    fetchLocations();
  };

  const handlePhaseChange = (phase) => {
    setSimPhase(phase);
    simPhaseRef.current = phase;
    if (isSimulatingRef.current) executeSimulationStep(simStepRef.current, phase === 'auto' ? null : phase);
  };

  // Re-mask simulated vehicles immediately when Ghost Mode changes.
  useEffect(() => {
    if (isSimulatingRef.current) executeSimulationStep(simStepRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ghostMode]);

  // ---- Derived convoy state -----------------------------------------------
  const liveMemberCount = members.filter((member) => isMemberSharingLive(member, clock)).length;
  const displayedMembers = isSimulating ? simulatedMembers : members;

  const { leader, laggingMembers, validVehicles } = useMemo(() => {
    const valid = getValidConvoyVehicles(displayedMembers, clock);
    if (valid.length === 0) return { leader: null, laggingMembers: [], validVehicles: [] };
    const lead = selectConvoyLeader(valid);
    const lagging = [];
    const withDistance = valid.map((veh) => {
      if (veh.user_id === lead.user_id) return { ...veh, distance_to_leader_km: 0 };
      const distKm = Number(calculateHaversineDistance(
        { latitude: lead.latitude, longitude: lead.longitude },
        { latitude: veh.latitude, longitude: veh.longitude }
      ).toFixed(2));
      if (distKm > DEFAULT_CONVOY_LAG_THRESHOLD_KM) lagging.push({ ...veh, lag_distance_km: distKm });
      return { ...veh, distance_to_leader_km: distKm };
    });
    return { leader: lead, laggingMembers: lagging, validVehicles: withDistance };
  }, [displayedMembers, clock]);

  const distanceById = useMemo(
    () => new Map(validVehicles.map((veh) => [veh.user_id, veh.distance_to_leader_km])),
    [validVehicles]
  );

  useEffect(() => {
    if (isTripEnded || validVehicles.length === 0 || !leader) return;
    const evaluation = evaluateConvoyAlertRegistry(alertRegistryRef.current, validVehicles, leader);
    alertRegistryRef.current = evaluation.registry;
    if (evaluation.emittedAlerts?.length) {
      window.dispatchEvent(new CustomEvent('convoy:separation_alert', { detail: { tripId, alerts: evaluation.emittedAlerts } }));
      onSeparationAlert?.(evaluation.emittedAlerts);
    }
  }, [validVehicles, leader, tripId, onSeparationAlert, isTripEnded]);

  const mapMembers = useMemo(() => displayedMembers.map((member) => {
    const status = getMemberLocationStatus(member, clock);
    if (status === 'unavailable') return { ...member, latitude: null, longitude: null, location_status: status };
    return status === member.location_status ? member : { ...member, location_status: status };
  }), [displayedMembers, clock]);

  useEffect(() => {
    if (!isSimulating && hasMembersUpdateRef.current && typeof onTelemetryUpdate === 'function') {
      onTelemetryUpdate(members);
    }
  }, [members, isSimulating, onTelemetryUpdate]);

  const sharingCopy = describeSharingStatus(sharingStatus, { fixIsStale: sharing.fixIsStale, syncError: sharing.syncError });
  const toggleSharing = (next) => {
    if (next) sharing.startSharing(tripId);
    else sharing.stopSharing();
  };

  return (
    <div className="convoy-tracker-container">
      {sosState.activeAlerts.length > 0 && (
        <div className="sos-alert-banner" role="alert" data-testid="sos-alert-banner">
          <div className="sos-alert-banner-header">
            <span className="sos-alert-banner-badge">EMERGENCY SOS</span>
            <strong>
              {sosState.activeAlerts.length === 1
                ? '1 active SOS alert in the convoy'
                : `${sosState.activeAlerts.length} active SOS alerts in the convoy`}
            </strong>
          </div>
          {sosState.actionError && <div className="sos-feedback-pill is-error" role="alert">{sosState.actionError}</div>}
          <div className="sos-alert-banner-list">
            {sosState.activeAlerts.map((alert) => {
              const isResolving = sosState.resolvingId === alert.id;
              const memberLabel = alert.user_name || (alert.user_id != null ? `Member #${alert.user_id}` : 'Trip member');
              const hasCoords = alert.latitude != null && alert.longitude != null;
              return (
                <div key={alert.id} className="sos-alert-banner-item" data-testid={`sos-banner-item-${alert.id}`}>
                  <div className="sos-alert-banner-info">
                    <div className="sos-alert-banner-meta">
                      <strong>{memberLabel}</strong>
                      <span className="sos-alert-status-pill">{String(alert.status || 'active').toUpperCase()}</span>
                      {alert.created_at && <span className="sos-alert-time">{new Date(alert.created_at).toLocaleTimeString()}</span>}
                    </div>
                    <div className="sos-alert-banner-msg">{alert.message || 'Emergency assistance requested immediately.'}</div>
                    {hasCoords && (
                      <div className="sos-alert-banner-coords">
                        GPS: {Number(alert.latitude).toFixed(4)}, {Number(alert.longitude).toFixed(4)}
                      </div>
                    )}
                  </div>
                  {isHost && (
                    <button type="button" className="sos-banner-resolve-btn" disabled={isResolving}
                      onClick={() => sosState.resolveAlert(alert.id)} data-testid={`sos-resolve-btn-${alert.id}`}>
                      {isResolving ? 'Resolving…' : 'Resolve SOS'}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {laggingMembers.length > 0 && (
        <div className="convoy-lag-alert-banner" data-testid="convoy-lag-alert-banner" role="status">
          <TriangleAlert size={20} aria-hidden="true" />
          <div>
            <div className="convoy-lag-alert-title">Convoy is separating</div>
            <div className="convoy-lag-alert-desc">
              {laggingMembers.map((m) => `${m.name} is ${m.lag_distance_km} km behind the lead`).join('; ')}.
              Consider slowing down to regroup.
            </div>
          </div>
        </div>
      )}

      {isTripEnded && (
        <div className="convoy-ended-notice" role="status">
          <Flag size={18} aria-hidden="true" />
          <div>
            <strong>Trip ended</strong>
            <span>Live location sharing is closed for this trip.</span>
          </div>
        </div>
      )}

      <div className="convoy-toolbar">
        <div className="convoy-toolbar__status">
          <span className={`convoy-status-pill ${isConnected ? '' : 'offline'}`}>
            <span className={isConnected ? 'pulse-dot-green' : 'convoy-status-dot'} aria-hidden="true" />
            {isTripEnded ? 'Live updates closed' : isConnected ? 'Live updates on' : supabase ? 'Connecting…' : 'Live updates unavailable'}
          </span>
          <span className="convoy-toolbar__count">{liveMemberCount} sharing live</span>
        </div>
        <div className="convoy-toolbar__controls" role="group" aria-label="Your location">
          <Switch
            label="Share my location"
            description="Keeps sharing while you use other trip tabs"
            checked={isSharingHere}
            onChange={toggleSharing}
            disabled={isTripEnded}
            tone="live"
            status={<span className={`switch-status-chip tone-${sharingCopy.tone}`}>{sharingCopy.text}</span>}
            data-testid="share-location-switch"
          />
          <Switch
            label="Ghost Mode"
            description={isSharingHere ? 'Members see you in the convoy, not where you are' : 'Applies whenever you share'}
            checked={ghostMode}
            onChange={(next) => sharing.setGhostMode(tripId, next)}
            disabled={isTripEnded}
            tone="ghost"
            status={<span className={`switch-status-chip tone-${ghostMode ? 'ghost' : 'muted'}`}>
              {ghostMode ? <><EyeOff size={12} aria-hidden="true" /> Hidden</> : 'Visible'}
            </span>}
            data-testid="ghost-mode-switch"
          />
        </div>
      </div>
      {sharingStatus === SHARING_STATUS.DENIED && (
        <p className="convoy-hint" role="alert">
          Your browser blocked location access. Allow location for this site in the browser’s site settings, then turn sharing on again.
        </p>
      )}
      {isSharingHere && (
        <p className="convoy-hint">
          <Radio size={13} aria-hidden="true" /> Phones and browsers may pause GPS when the screen locks or this tab is in the background.
          Keep ConvoySync open while driving.
        </p>
      )}

      <div className="convoy-body-grid">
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

        <aside className="convoy-roster-panel" aria-label="Convoy members">
          <div className="convoy-roster-header">
            <span>{isSimulating ? 'Simulated vehicles' : 'Convoy'} <span className="convoy-roster-count">{displayedMembers.length}</span></span>
            <span className="convoy-roster-lead">Lead {leader?.speed_kmh || 0} km/h</span>
          </div>
          <div className="convoy-roster-list">
            {displayedMembers.length === 0 ? (
              <div className="convoy-roster-empty">
                <MapPin size={20} aria-hidden="true" />
                <span>No live locations yet. Turn on <strong>Share my location</strong> to appear here.</span>
              </div>
            ) : (
              displayedMembers.map((member) => {
                const isLeader = leader && leader.user_id === member.user_id;
                const distance = distanceById.get(member.user_id);
                const isLagging = distance > DEFAULT_CONVOY_LAG_THRESHOLD_KM;
                const isMe = !member.is_simulated && Number(member.user_id) === Number(user?.id);
                return (
                  <div key={member.user_id}
                    className={`convoy-member-card ${isLeader ? 'is-leader' : ''} ${isLagging ? 'is-lagging' : ''}`}>
                    <div className="member-top-row">
                      <div className="member-name-tag">
                        <span className="member-name">{member.name}{isMe ? ' (you)' : ''}</span>
                        {isLeader && <span className="member-lead-tag">Lead</span>}
                        {renderMemberStatusPill(member, clock)}
                      </div>
                      <div className="member-speed-badge">{member.speed_kmh != null ? `${member.speed_kmh} km/h` : '—'}</div>
                    </div>
                    <div className="member-metrics-row">
                      <span>
                        {member.latitude != null && member.longitude != null
                          ? `${member.latitude.toFixed(4)}, ${member.longitude.toFixed(4)}`
                          : 'Position hidden'}
                      </span>
                      {distance != null && (
                        <span className={isLagging ? 'metric-danger' : ''}>{isLeader ? 'Leading' : `${distance} km behind`}</span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </aside>
      </div>

      {SIMULATION_ENABLED && (
        <div className="convoy-dev-tools" data-testid="convoy-dev-tools">
          <span className="sim-badge">DEV</span>
          <span className="sim-route-text">
            Highway simulation (this browser only){isSimulating ? ` · step ${(simStep % 30) + 1}/30` : ''}
          </span>
          <button type="button" onClick={isSimulating ? stopSimulation : startSimulation} disabled={isTripEnded}
            className={`btn btn-sm ${isSimulating ? 'btn-danger-outline' : 'btn-secondary'}`}>
            {isSimulating ? 'Stop Sim' : 'Simulate Drive'}
          </button>
          {isSimulating && (
            <div className="convoy-sim-scenario-buttons" data-testid="sim-scenario-bar" role="group" aria-label="Simulation scenario">
              {[['auto', 'Auto loop'], ['safe', 'Safe pack'], ['warning', 'Trigger lag'], ['regroup', 'Regroup']].map(([id, label]) => (
                <button key={id} type="button" aria-pressed={simPhase === id}
                  className={`sim-phase-btn ${simPhase === id ? 'active' : ''}`} onClick={() => handlePhaseChange(id)}>
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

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
    </div>
  );
};

export default ConvoyTracker;
