/**
 * Pure utilities and Realtime controller for Sprint 4 SOS Reception (Jay).
 *
 * Kept free of React imports so deduplication, Broadcast + Postgres Changes
 * reconciliation, reconnection refetching, map marker building, and cleanup
 * can be unit-tested deterministically with `node --test`.
 */

import {
  SOS_REALTIME_EVENTS,
  getSosChannelTopic,
  buildSosChannelConfig,
  buildSosPostgresChangesConfig,
  extractSosCoordinates,
  syncRealtimeAuthFromSupabase,
} from './sosSender.js';

export { SOS_REALTIME_EVENTS, getSosChannelTopic, buildSosChannelConfig, buildSosPostgresChangesConfig };

const VALID_SOS_EVENTS = new Set(Object.values(SOS_REALTIME_EVENTS));
const DEFAULT_EVENT_DEDUPE_TTL_MS = 3000;
const SOS_REFRESH_RETRY_DELAY_MS = 1000;

/**
 * Normalized TanStack Query cache key for active SOS alerts of a trip (optionally user-scoped).
 */
export function getSosQueryKey(tripId, userId = null) {
  const base = ['sos-alerts', tripId != null ? String(tripId) : ''];
  if (userId != null && userId !== '') {
    base.push(String(userId));
  }
  return base;
}

/**
 * Deduplicates SOS alerts by `sos.id`, keeps only active alerts, and sorts newest first.
 */
export function deduplicateSosAlerts(alerts) {
  if (!Array.isArray(alerts)) return [];

  const byId = new Map();
  for (const item of alerts) {
    if (!item || item.id == null) continue;
    const status = typeof item.status === 'string' ? item.status.toLowerCase() : 'active';
    if (status === 'cancelled' || status === 'resolved') {
      byId.delete(String(item.id));
      continue;
    }
    const key = String(item.id);
    const prev = byId.get(key);
    byId.set(key, prev ? { ...prev, ...item } : item);
  }

  return Array.from(byId.values()).sort((a, b) => {
    const tA = a.created_at ? Date.parse(a.created_at) : 0;
    const tB = b.created_at ? Date.parse(b.created_at) : 0;
    if (Number.isFinite(tA) && Number.isFinite(tB) && tA !== tB) {
      return tB - tA;
    }
    return Number(b.id) - Number(a.id);
  });
}

/**
 * Removes an SOS alert by ID from a cached alert list.
 */
export function removeSosAlertById(alerts, sosId) {
  if (!Array.isArray(alerts) || sosId == null) return Array.isArray(alerts) ? alerts : [];
  const target = String(sosId);
  return alerts.filter((item) => item && String(item.id) !== target);
}

/**
 * Upserts or removes an SOS alert in a cached list based on its status.
 */
export function upsertSosAlert(alerts, alert) {
  if (!alert || alert.id == null) return deduplicateSosAlerts(alerts);
  const status = typeof alert.status === 'string' ? alert.status.toLowerCase() : 'active';
  if (status === 'cancelled' || status === 'resolved') {
    return removeSosAlertById(alerts, alert.id);
  }
  const base = Array.isArray(alerts) ? alerts : [];
  return deduplicateSosAlerts([...base, alert]);
}

/**
 * Builds validated Leaflet map marker descriptors from active SOS alerts.
 * Alerts without valid GPS coordinates are omitted from map markers (they still
 * appear in the SOS alert banner).
 */
export function buildSosMapMarkers(alerts) {
  const active = deduplicateSosAlerts(alerts);
  const markers = [];

  for (const alert of active) {
    const coords = extractSosCoordinates(alert);
    if (!coords) continue;

    markers.push({
      id: alert.id,
      position: [coords.latitude, coords.longitude],
      latitude: coords.latitude,
      longitude: coords.longitude,
      userId: alert.user_id,
      userName: alert.user_name || (alert.user_id != null ? `Member #${alert.user_id}` : 'Trip Member'),
      status: alert.status || 'active',
      message: alert.message || 'Emergency assistance requested immediately.',
      createdAt: alert.created_at || null,
      updatedAt: alert.updated_at || null,
      alert,
    });
  }

  return markers;
}

/**
 * Normalizes a Postgres Changes payload from `public.sos_alerts` into an
 * internal SOS lifecycle descriptor `{ event, alertId, isRemoval }`.
 */
export function classifyPostgresSosChange(payload) {
  if (!payload || typeof payload !== 'object') return null;

  const eventType = String(payload.eventType || payload.event || '').toUpperCase();
  const nextRow = payload.new && typeof payload.new === 'object' ? payload.new : null;
  const oldRow = payload.old && typeof payload.old === 'object' ? payload.old : null;
  const alertId = nextRow?.id ?? oldRow?.id ?? null;
  if (alertId == null) return null;

  if (eventType === 'DELETE') {
    return { event: SOS_REALTIME_EVENTS.CANCELLED, alertId, isRemoval: true };
  }

  const nextStatus = typeof nextRow?.status === 'string' ? nextRow.status.toLowerCase() : null;
  if (nextStatus === 'cancelled') {
    return { event: SOS_REALTIME_EVENTS.CANCELLED, alertId, isRemoval: true };
  }
  if (nextStatus === 'resolved') {
    return { event: SOS_REALTIME_EVENTS.RESOLVED, alertId, isRemoval: true };
  }
  if (eventType === 'INSERT') {
    return { event: SOS_REALTIME_EVENTS.TRIGGERED, alertId, isRemoval: false };
  }
  if (eventType === 'UPDATE') {
    return { event: SOS_REALTIME_EVENTS.ACKNOWLEDGED, alertId, isRemoval: false };
  }

  return null;
}

/**
 * Creates a trip-scoped Supabase Realtime SOS receiver controller that:
 * - Subscribes to private broadcast channel `sos-alerts:{tripId}`
 * - Subscribes to `postgres_changes` on `public.sos_alerts` filtered by `trip_id=eq.{tripId}`
 * - Deduplicates duplicate Broadcast / Postgres events
 * - Refetches full alert details via authenticated API (never trusting broadcast payloads
 *   as authoritative confirmation of GPS or closure)
 * - Retains existing alerts in UI if API refresh fails
 * - Refetches active alerts on `SUBSCRIBED` (including reconnects)
 * - Cleans up the channel cleanly on `dispose()`
 */
export function createSosRealtimeController({
  tripId,
  userId = null,
  supabaseClient,
  queryClient,
  fetchActiveSosApi,
  onStatusChange = () => {},
  onChannelReady = () => {},
  onError = () => {},
  nowFn = () => Date.now(),
  dedupeTtlMs = DEFAULT_EVENT_DEDUPE_TTL_MS,
  refreshRetryDelayMs = SOS_REFRESH_RETRY_DELAY_MS,
} = {}) {
  const queryKey = getSosQueryKey(tripId, userId);
  let channel = null;
  let disposed = false;
  let isConnected = false;
  const refreshController = new AbortController();
  let inFlightRefresh = null;
  let pendingRefetch = false;
  const recentEventTimestamps = new Map();

  const pruneRecentEvents = (now) => {
    for (const [k, ts] of recentEventTimestamps.entries()) {
      if (now - ts > dedupeTtlMs) {
        recentEventTimestamps.delete(k);
      }
    }
  };

  const isDuplicateEvent = (eventName, alertId) => {
    if (!eventName || alertId == null) return false;
    const now = nowFn();
    pruneRecentEvents(now);
    const key = `${eventName}:${String(alertId)}`;
    const prev = recentEventTimestamps.get(key);
    if (prev !== undefined && now - prev <= dedupeTtlMs) {
      return true;
    }
    recentEventTimestamps.set(key, now);
    return false;
  };

  const clearEventDedupe = (eventName, alertId) => {
    if (!eventName || alertId == null) return;
    recentEventTimestamps.delete(`${eventName}:${String(alertId)}`);
  };

  const reconcileActiveAlerts = async () => {
    if (disposed || !tripId || typeof fetchActiveSosApi !== 'function') {
      return { ok: false, alerts: [] };
    }

    if (inFlightRefresh) {
      pendingRefetch = true;
      return inFlightRefresh;
    }

    const runFetch = async () => {
      const options = { signal: refreshController.signal };
      try {
        const res = await fetchActiveSosApi(tripId, options).catch(async (error) => {
          const status = error?.response?.status;
          const transient = status == null || status >= 500;
          if (disposed || error?.code === 'ERR_CANCELED' || !transient) throw error;

          // Both Realtime deliveries may have been deduplicated before the read failed.
          await new Promise((resolve) => setTimeout(resolve, refreshRetryDelayMs));
          if (disposed) throw error;
          return fetchActiveSosApi(tripId, options);
        });
        if (disposed) return { ok: false, alerts: [] };
        const raw = Array.isArray(res?.data) ? res.data : Array.isArray(res) ? res : [];
        const deduped = deduplicateSosAlerts(raw);
        queryClient?.setQueryData?.(queryKey, deduped);
        return { ok: true, alerts: deduped };
      } catch (err) {
        if (!disposed) {
          onError(err);
        }
        return { ok: false, alerts: [], error: err };
      } finally {
        inFlightRefresh = null;
        if (!disposed && pendingRefetch) {
          pendingRefetch = false;
          // Fire follow-up reconciliation if another event arrived while fetching
          reconcileActiveAlerts();
        }
      }
    };

    inFlightRefresh = runFetch();
    return inFlightRefresh;
  };

  const handleBroadcastPayload = async (envelope) => {
    if (disposed) return { handled: false, reason: 'disposed' };
    const payload = envelope?.payload ?? envelope;
    if (!payload || payload.alert_id == null || !VALID_SOS_EVENTS.has(payload.event)) {
      return { handled: false, reason: 'invalid_payload' };
    }

    const { alert_id: alertId, event } = payload;

    if (isDuplicateEvent(event, alertId)) {
      return { handled: false, reason: 'duplicate' };
    }

    // Do NOT remove on broadcast alone; confirm closure via authorized API refresh.
    const result = await reconcileActiveAlerts();
    if (!result.ok) {
      clearEventDedupe(event, alertId);
      return { handled: false, reason: 'refresh_failed', event, alertId };
    }
    return { handled: true, event, alertId };
  };

  const handlePostgresChange = async (payload) => {
    if (disposed) return { handled: false, reason: 'disposed' };
    const classified = classifyPostgresSosChange(payload);
    if (!classified) {
      return { handled: false, reason: 'ignored' };
    }

    const { event, alertId } = classified;

    if (isDuplicateEvent(event, alertId)) {
      return { handled: false, reason: 'duplicate' };
    }

    const result = await reconcileActiveAlerts();
    if (!result.ok) {
      clearEventDedupe(event, alertId);
      return { handled: false, reason: 'refresh_failed', event, alertId };
    }
    return { handled: true, event, alertId };
  };

  const start = async () => {
    if (disposed || !tripId || !supabaseClient) return null;

    await syncRealtimeAuthFromSupabase(supabaseClient);
    if (disposed) return null;

    channel = supabaseClient.channel(getSosChannelTopic(tripId), buildSosChannelConfig());

    for (const eventName of Object.values(SOS_REALTIME_EVENTS)) {
      channel.on('broadcast', { event: eventName }, (envelope) => {
        handleBroadcastPayload(envelope);
      });
    }

    channel.on('postgres_changes', buildSosPostgresChangesConfig(tripId), (payload) => {
      handlePostgresChange(payload);
    });

    channel.subscribe((status) => {
      if (disposed) return;
      const connected = status === 'SUBSCRIBED';
      isConnected = connected;
      onStatusChange(connected, status);
      if (connected) {
        reconcileActiveAlerts();
      }
    });

    onChannelReady(channel);
    return channel;
  };

  const dispose = () => {
    disposed = true;
    refreshController.abort();
    isConnected = false;
    pendingRefetch = false;
    onStatusChange(false, 'CLOSED');
    if (channel && supabaseClient?.removeChannel) {
      try {
        supabaseClient.removeChannel(channel);
      } catch (_) {}
    }
    channel = null;
    onChannelReady(null);
  };

  return {
    start,
    dispose,
    reconcileActiveAlerts,
    handleBroadcastPayload,
    handlePostgresChange,
    // The backend publishes every SOS change from the transaction that saves it;
    // browsers only receive on this channel (they have no permission to send).
    publishEvent: async () => false,
    getChannel: () => channel,
    isConnected: () => isConnected,
  };
}
