import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  AlertTriangle,
  Volume2,
  VolumeX,
  MessageSquare,
  CheckCircle2,
  XCircle,
  ShieldCheck,
  Copy,
  Check,
} from 'lucide-react';
import {
  createSosAlert,
  getActiveSosAlerts,
  cancelSosAlert,
  acknowledgeSosAlert,
  resolveSosAlert,
} from '../api/sos';
import { supabase } from '../utils/supabase';
import {
  SOS_HOLD_DURATION_MS,
  SOS_CANCEL_WINDOW_MS,
  SOS_REALTIME_EVENTS,
  getSosChannelTopic,
  buildSosChannelConfig,
  buildSosPostgresChangesConfig,
  formatSosDispatchFeedback,
  syncRealtimeAuthFromSupabase,
  handlePrivateSosBroadcast,
  extractFreshSosCoordinates,
  buildSosSmsDraft,
  buildFreshSosSmsDraft,
  dispatchServerConfirmedSos,
  publishSosRealtimeEvent,
  createSosSiren,
  createSosTriggerController,
} from '../utils/sosSender';

const formatCountdownSec = (ms) => Math.max(0, Math.ceil(ms / 1000));

const SosSenderPanel = ({
  tripId,
  tripTitle = '',
  currentUser = null,
  isHost = false,
  realGpsLocation = null,
  sharedSosState = null,
}) => {
  const [sosMessage, setSosMessage] = useState('');
  const [triggerState, setTriggerState] = useState({
    phase: 'idle',
    holdProgress: 0,
    cancelRemainingMs: 0,
    shortTapRejected: false,
    feedback: '',
  });
  const [activeAlerts, setActiveAlerts] = useState([]);
  const [sirenEnabled, setSirenEnabled] = useState(true);
  const [sirenPlaying, setSirenPlaying] = useState(false);
  const [showOfflineDraft, setShowOfflineDraft] = useState(false);
  const [offlineSmsCoords, setOfflineSmsCoords] = useState(null);
  const [offlineConfirmedAt, setOfflineConfirmedAt] = useState(null);
  const [copiedSms, setCopiedSms] = useState(false);
  const [actionBusyId, setActionBusyId] = useState(null);
  const [actionError, setActionError] = useState('');

  const controllerRef = useRef(null);
  const sirenRef = useRef(null);
  const sosChannelRef = useRef(null);
  const sosRealtimeConnectedRef = useRef(false);
  const refreshSeqRef = useRef(0);
  const isMountedRef = useRef(true);
  const latestPayloadContextRef = useRef({});

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const [gpsClock, setGpsClock] = useState(() => Date.now());

  useEffect(() => {
    if (!realGpsLocation && !offlineSmsCoords) return undefined;
    const timer = setInterval(() => setGpsClock(Date.now()), 10_000);
    return () => clearInterval(timer);
  }, [realGpsLocation, offlineSmsCoords]);

  const liveCoords = useMemo(
    () => extractFreshSosCoordinates(realGpsLocation, { now: gpsClock }),
    [realGpsLocation, gpsClock]
  );
  latestPayloadContextRef.current = {
    tripId,
    sosMessage,
    realGpsLocation,
    liveCoords,
    sirenEnabled,
  };

  const refreshActiveAlerts = async () => {
    if (!tripId) return;
    const seq = ++refreshSeqRef.current;
    try {
      const res = await getActiveSosAlerts(tripId);
      if (isMountedRef.current && seq === refreshSeqRef.current) {
        setActiveAlerts(Array.isArray(res.data) ? res.data : []);
      }
    } catch (err) {
      console.warn('Failed to load active SOS alerts:', err);
    }
  };

  // Initial load + private broadcast (ack: true, minimal payload) + access-controlled postgres_changes fallback
  // Skipped when ConvoyTracker supplies `sharedSosState` so there is only ONE `sos-alerts:{tripId}` subscription.
  useEffect(() => {
    if (sharedSosState || !tripId) return undefined;
    refreshActiveAlerts();

    if (!supabase) return undefined;
    let isCancelled = false;
    let channel = null;

    const handleBroadcastEvent = async ({ payload }) => {
      const seq = ++refreshSeqRef.current;
      try {
        const result = await handlePrivateSosBroadcast({
          tripId,
          payload,
          fetchActiveSosApi: getActiveSosAlerts,
        });
        if (!isCancelled && isMountedRef.current && result.fetched && seq === refreshSeqRef.current) {
          setActiveAlerts(result.alerts);
        }
      } catch (err) {
        console.warn('Authorized SOS fetch after private broadcast failed:', err);
      }
    };

    const connectPrivateChannel = async () => {
      await syncRealtimeAuthFromSupabase(supabase);
      if (isCancelled) return;

      channel = supabase.channel(getSosChannelTopic(tripId), buildSosChannelConfig());
      for (const eventName of Object.values(SOS_REALTIME_EVENTS)) {
        channel.on('broadcast', { event: eventName }, handleBroadcastEvent);
      }
      channel
        .on('postgres_changes', buildSosPostgresChangesConfig(tripId), () => {
          refreshActiveAlerts();
        })
        .subscribe((status) => {
          const connected = status === 'SUBSCRIBED';
          sosRealtimeConnectedRef.current = connected;
          if (connected) {
            refreshActiveAlerts();
          }
        });

      sosChannelRef.current = channel;
    };

    connectPrivateChannel();

    return () => {
      isCancelled = true;
      sosRealtimeConnectedRef.current = false;
      if (channel) {
        if (sosChannelRef.current === channel) sosChannelRef.current = null;
        supabase.removeChannel(channel);
      }
    };
  }, [tripId, sharedSosState]);

  const stopSiren = () => {
    sirenRef.current?.stop();
    setSirenPlaying(false);
  };

  const resolveBestSosCoordinates = async () => {
    const existing = extractFreshSosCoordinates(latestPayloadContextRef.current.realGpsLocation, {
      now: Date.now(),
    });
    if (existing) return existing;
    if (typeof navigator === 'undefined' || !navigator.geolocation) return null;

    return new Promise((resolve) => {
      try {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            const capturedAt = new Date().toISOString();
            resolve(
              extractFreshSosCoordinates(
                {
                  latitude: pos.coords.latitude,
                  longitude: pos.coords.longitude,
                  recorded_at: capturedAt,
                },
                { now: Date.now() }
              )
            );
          },
          () => resolve(null),
          { enableHighAccuracy: true, timeout: 2500, maximumAge: 0 }
        );
      } catch {
        resolve(null);
      }
    });
  };

  const submitConfirmedSos = async () => {
    const { tripId: activeTripId, sosMessage: note } = latestPayloadContextRef.current;
    setActionError('');
    setOfflineConfirmedAt(null);

    const resolvedFix = await resolveBestSosCoordinates();
    setOfflineSmsCoords(resolvedFix || null);

    const trimmedMsg = note.trim();
    const payload = {
      ...(resolvedFix ? { latitude: resolvedFix.latitude, longitude: resolvedFix.longitude } : {}),
      ...(trimmedMsg ? { message: trimmedMsg } : {}),
    };

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      stopSiren();
      setShowOfflineDraft(true);
      controllerRef.current?.markError(
        'Device appears offline. Use the pre-filled SMS draft below to reach help.'
      );
      return;
    }

    try {
      const effectiveChannel = sharedSosState?.channelRef?.current ?? sosChannelRef.current;
      const effectiveConnected = sharedSosState
        ? Boolean(sharedSosState.realtimeConnectedRef?.current)
        : sosRealtimeConnectedRef.current;

      const { alert, broadcastConfirmed } = await dispatchServerConfirmedSos({
        tripId: activeTripId,
        payload,
        submitSosApi: createSosAlert,
        channel: effectiveChannel,
        isRealtimeConnected: effectiveConnected,
      });

      stopSiren();
      if (!isMountedRef.current) return;
      setShowOfflineDraft(false);
      setSosMessage('');
      if (sharedSosState?.recordCreatedAlert) {
        sharedSosState.recordCreatedAlert(alert);
      } else {
        setActiveAlerts((prev) => [alert, ...prev.filter((item) => item.id !== alert.id)]);
      }
      controllerRef.current?.markSent(
        formatSosDispatchFeedback(alert.id, broadcastConfirmed)
      );
    } catch (err) {
      stopSiren();
      if (!isMountedRef.current) return;
      setShowOfflineDraft(true);
      const detail =
        err?.response?.data?.detail ||
        'Could not send live SOS over network. Open the offline SMS draft below.';
      controllerRef.current?.markError(detail);
    }
  };

  useEffect(() => {
    sirenRef.current = createSosSiren();
    controllerRef.current = createSosTriggerController({
      holdDurationMs: SOS_HOLD_DURATION_MS,
      cancelWindowMs: SOS_CANCEL_WINDOW_MS,
      onStateChange: (nextState) => {
        setTriggerState(nextState);
        if (nextState.phase === 'countdown' && latestPayloadContextRef.current.sirenEnabled) {
          const started = sirenRef.current?.start();
          setSirenPlaying(Boolean(started));
        }
        if (
          nextState.phase === 'cancelled' ||
          nextState.phase === 'idle' ||
          nextState.phase === 'error'
        ) {
          stopSiren();
        }
      },
      onTriggerReady: submitConfirmedSos,
    });

    return () => {
      controllerRef.current?.dispose();
      sirenRef.current?.stop();
    };
  }, [tripId]);

  const handleHoldStart = (e) => {
    if (e?.type === 'keydown') {
      if (e.key !== ' ' && e.key !== 'Enter') return;
      if (e.repeat) return;
      e.preventDefault();
    }
    controllerRef.current?.startHold();
  };

  const handleHoldEnd = (e) => {
    if (e?.type === 'keyup' && e.key !== ' ' && e.key !== 'Enter') return;
    controllerRef.current?.releaseHold();
  };

  const handleCancelCountdown = () => {
    controllerRef.current?.cancelCountdown();
    stopSiren();
  };

  const handleSendImmediately = () => {
    controllerRef.current?.sendImmediately();
  };

  const handleAlertLifecycleAction = async (alertItem, action) => {
    if (sharedSosState) {
      try {
        if (action === 'cancel') await sharedSosState.cancelAlert(alertItem.id);
        else if (action === 'acknowledge') await sharedSosState.acknowledgeAlert(alertItem.id);
        else await sharedSosState.resolveAlert(alertItem.id);
      } catch (_) {
        // Error state is managed by sharedSosState.actionError
      }
      return;
    }

    setActionError('');
    setActionBusyId(alertItem.id);
    try {
      const apiFn =
        action === 'cancel'
          ? cancelSosAlert
          : action === 'acknowledge'
          ? acknowledgeSosAlert
          : resolveSosAlert;
      const res = await apiFn(tripId, alertItem.id);
      const updated = res.data;

      const eventMap = {
        cancel: SOS_REALTIME_EVENTS.CANCELLED,
        acknowledge: SOS_REALTIME_EVENTS.ACKNOWLEDGED,
        resolve: SOS_REALTIME_EVENTS.RESOLVED,
      };
      await publishSosRealtimeEvent(
        sosChannelRef.current,
        eventMap[action],
        updated,
        sosRealtimeConnectedRef.current
      );

      if (!isMountedRef.current) return;
      if (action === 'cancel' || action === 'resolve') {
        setActiveAlerts((prev) => prev.filter((item) => item.id !== alertItem.id));
      } else {
        setActiveAlerts((prev) =>
          prev.map((item) => (item.id === alertItem.id ? { ...item, ...updated } : item))
        );
      }
    } catch (err) {
      if (isMountedRef.current) {
        setActionError(err?.response?.data?.detail || `Failed to ${action} SOS alert.`);
      }
    } finally {
      if (isMountedRef.current) {
        setActionBusyId(null);
      }
    }
  };

  const effectiveDraftFix =
    extractFreshSosCoordinates(realGpsLocation, { now: gpsClock }) ||
    extractFreshSosCoordinates(offlineSmsCoords, { now: gpsClock });

  const smsDraft = useMemo(
    () =>
      buildSosSmsDraft({
        tripId,
        tripTitle,
        senderName: currentUser?.name,
        location: effectiveDraftFix,
        now: gpsClock,
        message: sosMessage,
      }),
    [tripId, tripTitle, currentUser?.name, effectiveDraftFix, gpsClock, sosMessage]
  );

  const handleToggleOfflineDraft = async () => {
    const willOpen = !showOfflineDraft;
    setShowOfflineDraft(willOpen);
    if (!willOpen) return;

    const now = Date.now();
    setGpsClock(now);
    const freshLive = extractFreshSosCoordinates(realGpsLocation, { now });
    const freshCached = extractFreshSosCoordinates(offlineSmsCoords, { now });
    if (freshLive || freshCached) return;

    setOfflineSmsCoords(null);
    const freshFix = await resolveBestSosCoordinates();
    if (isMountedRef.current && freshFix) {
      setOfflineSmsCoords(freshFix);
      setGpsClock(Date.now());
    }
  };

  const handleOpenSmsDraft = async (event) => {
    event.preventDefault();

    // Revalidate at click time; gpsClock is only a display refresh and may be
    // older than the freshness window by the time the user opens the SMS app.
    const now = Date.now();
    let freshLocation =
      extractFreshSosCoordinates(realGpsLocation, { now }) ||
      extractFreshSosCoordinates(offlineSmsCoords, { now });

    if (!freshLocation) {
      freshLocation = await resolveBestSosCoordinates();
    }

    const actionNow = Date.now();
    const latestDraft = buildFreshSosSmsDraft({
      locations: [freshLocation],
      now: actionNow,
      tripId,
      tripTitle,
      senderName: currentUser?.name,
      message: sosMessage,
    });

    if (!isMountedRef.current) return;
    setOfflineSmsCoords(latestDraft.location);
    setGpsClock(actionNow);

    // Navigate only after the latest fix has been checked and the URI rebuilt.
    // When no fresh fix is available, the draft explicitly says coordinates
    // are unavailable rather than carrying forward an expired location.
    window.location.assign(latestDraft.smsUri);
  };

  const handleCopySmsDraft = async () => {
    const now = Date.now();
    setGpsClock(now);
    const freshLocation =
      extractFreshSosCoordinates(realGpsLocation, { now }) ||
      extractFreshSosCoordinates(offlineSmsCoords, { now });
    const latestDraft = buildSosSmsDraft({
      tripId,
      tripTitle,
      senderName: currentUser?.name,
      location: freshLocation,
      now,
      message: sosMessage,
    });
    try {
      await navigator.clipboard.writeText(latestDraft.body);
      if (!isMountedRef.current) return;
      setCopiedSms(true);
      setTimeout(() => {
        if (isMountedRef.current) setCopiedSms(false);
      }, 2000);
    } catch {
      if (isMountedRef.current) setCopiedSms(false);
    }
  };

  const displayedAlerts = sharedSosState ? sharedSosState.activeAlerts : activeAlerts;
  const displayedActionError = sharedSosState ? sharedSosState.actionError : actionError;
  const displayedBusyId = sharedSosState ? sharedSosState.actionBusyId : actionBusyId;

  const isHolding = triggerState.phase === 'holding';
  const isCountdown = triggerState.phase === 'countdown';
  const isSending = triggerState.phase === 'sending';

  return (
    <section className="sos-sender-panel" aria-labelledby="sos-sender-heading">
      <div className="sos-sender-header">
        <div className="sos-sender-title-row">
          <AlertTriangle size={20} className="sos-icon-alert" aria-hidden="true" />
          <div>
            <h3 id="sos-sender-heading">Emergency SOS Dispatch</h3>
            <p>Hold for 2 seconds to arm a 5-second cancellable SOS broadcast to your convoy.</p>
          </div>
        </div>

        <div className="sos-header-actions">
          <button
            type="button"
            className={`sos-siren-toggle ${sirenEnabled ? 'enabled' : ''}`}
            onClick={() => {
              const next = !sirenEnabled;
              setSirenEnabled(next);
              if (!next) stopSiren();
            }}
            aria-pressed={sirenEnabled}
          >
            {sirenEnabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
            <span>{sirenPlaying ? 'Mute Siren' : sirenEnabled ? 'Siren Ready' : 'Siren Muted'}</span>
          </button>

          <button
            type="button"
            className="sos-offline-toggle-btn"
            onClick={handleToggleOfflineDraft}
          >
            <MessageSquare size={15} />
            <span>{showOfflineDraft ? 'Hide Offline SMS' : 'Offline SMS Draft'}</span>
          </button>
        </div>
      </div>

      <div className="sos-compose-row">
        <label htmlFor="sos-emergency-note" className="sos-note-label">
          Emergency note (optional)
        </label>
        <input
          id="sos-emergency-note"
          type="text"
          maxLength={240}
          value={sosMessage}
          disabled={isCountdown || isSending}
          onChange={(e) => setSosMessage(e.target.value)}
          placeholder="e.g. Flat tire on NH66, pulled over safely on shoulder"
          className="sos-note-input"
        />
      </div>

      <div className="sos-trigger-area">
        {!isCountdown && !isSending ? (
          <button
            type="button"
            className={`sos-hold-btn ${isHolding ? 'is-holding' : ''}`}
            onPointerDown={handleHoldStart}
            onPointerUp={handleHoldEnd}
            onPointerLeave={handleHoldEnd}
            onPointerCancel={handleHoldEnd}
            onKeyDown={handleHoldStart}
            onKeyUp={handleHoldEnd}
            aria-label="Press and hold for 2 seconds to trigger Emergency SOS"
          >
            <span
              className="sos-hold-progress-fill"
              style={{ width: `${Math.round((triggerState.holdProgress || 0) * 100)}%` }}
            />
            <span className="sos-hold-btn-label">
              <AlertTriangle size={18} />
              {isHolding ? 'Keep holding to arm SOS...' : 'Hold 2s for Emergency SOS'}
            </span>
          </button>
        ) : (
          <div className="sos-countdown-banner" role="alert" aria-live="assertive">
            <div className="sos-countdown-text">
              <strong>
                {isSending
                  ? 'Broadcasting Emergency SOS...'
                  : `Sending SOS in ${formatCountdownSec(triggerState.cancelRemainingMs)}s`}
              </strong>
              <span>
                {liveCoords
                  ? `Attaching GPS: ${liveCoords.latitude.toFixed(4)}, ${liveCoords.longitude.toFixed(4)}`
                  : 'Checking GPS fix before dispatch...'}
              </span>
            </div>
            {!isSending && (
              <div className="sos-countdown-buttons">
                <button
                  type="button"
                  className="sos-cancel-window-btn"
                  onClick={handleCancelCountdown}
                >
                  <XCircle size={16} /> Cancel SOS
                </button>
                <button
                  type="button"
                  className="sos-send-now-btn"
                  onClick={handleSendImmediately}
                >
                  Send Now
                </button>
              </div>
            )}
          </div>
        )}

        {triggerState.feedback && (
          <div
            className={`sos-feedback-pill ${
              triggerState.phase === 'error'
                ? 'is-error'
                : triggerState.phase === 'sent'
                ? 'is-sent'
                : triggerState.phase === 'cancelled'
                ? 'is-cancelled'
                : 'is-info'
            }`}
            role="status"
          >
            {triggerState.feedback}
          </div>
        )}
      </div>

      {showOfflineDraft && (
        <div className="sos-offline-draft-card" role="region" aria-label="Offline SMS SOS Draft">
          <div className="sos-offline-draft-head">
            <strong>Offline SMS Draft</strong>
            <span>
              {smsDraft.hasCoordinates
                ? `GPS attached: ${smsDraft.formattedCoordinates}`
                : 'No live GPS fix yet — note coordinates manually if needed'}
            </span>
          </div>
          <pre className="sos-offline-draft-body">{smsDraft.body}</pre>
          <div className="sos-offline-draft-actions">
            <button
              type="button"
              className="convoy-btn convoy-btn-danger"
              onClick={handleOpenSmsDraft}
            >
              <MessageSquare size={15} /> Open SMS App
            </button>
            <button
              type="button"
              className="convoy-btn convoy-btn-secondary"
              onClick={handleCopySmsDraft}
            >
              {copiedSms ? <Check size={15} /> : <Copy size={15} />}
              {copiedSms ? 'Copied!' : 'Copy Draft'}
            </button>
            <button
              type="button"
              className="convoy-btn convoy-btn-primary"
              onClick={() => setOfflineConfirmedAt(new Date().toLocaleTimeString())}
            >
              <CheckCircle2 size={15} /> Confirm SMS Sent
            </button>
          </div>
          {offlineConfirmedAt && (
            <div className="sos-feedback-pill is-sent" role="status" style={{ marginTop: '8px' }}>
              Offline SMS SOS confirmed sent by sender at {offlineConfirmedAt}.
            </div>
          )}
        </div>
      )}

      {displayedActionError && (
        <div className="sos-feedback-pill is-error" role="alert">
          {displayedActionError}
        </div>
      )}

      {displayedAlerts.length > 0 && (
        <div className="sos-active-list" aria-label="Active SOS Alerts">
          <div className="sos-active-list-title">Active SOS Alerts ({displayedAlerts.length})</div>
          {displayedAlerts.map((alertItem) => {
            const isCreator = Number(alertItem.user_id) === Number(currentUser?.id);
            const busy = displayedBusyId === alertItem.id;
            return (
              <div key={alertItem.id} className="sos-active-item">
                <div>
                  <strong>
                    #{alertItem.id} — {alertItem.user_name || `Member #${alertItem.user_id}`}
                  </strong>
                  <p>{alertItem.message || 'Emergency assistance requested immediately.'}</p>
                  {alertItem.latitude != null && alertItem.longitude != null && (
                    <span className="sos-active-coords">
                      GPS: {Number(alertItem.latitude).toFixed(4)}, {Number(alertItem.longitude).toFixed(4)}
                    </span>
                  )}
                </div>
                <div className="sos-active-item-actions">
                  {(isCreator || isHost) && (
                    <button
                      type="button"
                      className="sos-item-btn cancel"
                      disabled={busy}
                      onClick={() => handleAlertLifecycleAction(alertItem, 'cancel')}
                    >
                      Cancel
                    </button>
                  )}
                  {isHost && (
                    <>
                      <button
                        type="button"
                        className="sos-item-btn ack"
                        disabled={busy}
                        onClick={() => handleAlertLifecycleAction(alertItem, 'acknowledge')}
                      >
                        Acknowledge
                      </button>
                      <button
                        type="button"
                        className="sos-item-btn resolve"
                        disabled={busy}
                        onClick={() => handleAlertLifecycleAction(alertItem, 'resolve')}
                      >
                        <ShieldCheck size={14} /> Resolve
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};

export default SosSenderPanel;
