import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  SOS_REALTIME_EVENTS,
  getSosQueryKey,
  getSosChannelTopic,
  buildSosChannelConfig,
  buildSosPostgresChangesConfig,
  deduplicateSosAlerts,
  removeSosAlertById,
  upsertSosAlert,
  buildSosMapMarkers,
  classifyPostgresSosChange,
  createSosRealtimeController,
} from './sosReceiver.js';

function createMockQueryClient() {
  const store = new Map();
  const serializeKey = (key) => JSON.stringify(key);
  return {
    getQueryData: (key) => store.get(serializeKey(key)),
    setQueryData: (key, updater) => {
      const k = serializeKey(key);
      const prev = store.get(k);
      const next = typeof updater === 'function' ? updater(prev) : updater;
      store.set(k, next);
      return next;
    },
  };
}

function createMockSupabase() {
  const channels = [];
  const removedChannels = [];
  let authToken = 'test-jwt';

  return {
    auth: {
      getSession: async () => ({ data: { session: { access_token: authToken } } }),
    },
    realtime: {
      setAuth: async (token) => {
        authToken = token;
      },
    },
    channel: (topic, config) => {
      const listeners = [];
      let subscribeCb = null;
      const ch = {
        topic,
        config,
        on: (type, filter, handler) => {
          listeners.push({ type, filter, handler });
          return ch;
        },
        subscribe: (cb) => {
          subscribeCb = cb;
          return ch;
        },
        send: async () => 'ok',
        // Test helpers:
        _emitStatus: (status) => subscribeCb?.(status),
        _emitBroadcast: async (event, payload) => {
          for (const l of listeners) {
            if (l.type === 'broadcast' && l.filter?.event === event) {
              await l.handler({ event, payload });
            }
          }
        },
        _emitPostgresChange: async (payload) => {
          for (const l of listeners) {
            if (l.type === 'postgres_changes') {
              await l.handler(payload);
            }
          }
        },
      };
      channels.push(ch);
      return ch;
    },
    removeChannel: (ch) => {
      removedChannels.push(ch);
    },
    _channels: channels,
    _removedChannels: removedChannels,
  };
}

describe('SOS alert deduplication and map marker building', () => {
  it('deduplicates alerts by sos.id and drops cancelled/resolved alerts', () => {
    const deduped = deduplicateSosAlerts([
      { id: 10, user_id: 1, user_name: 'Alice', status: 'active', created_at: '2026-12-01T10:00:00Z' },
      { id: 10, user_id: 1, user_name: 'Alice', status: 'active', message: 'Updated', created_at: '2026-12-01T10:00:00Z' },
      { id: 11, user_id: 2, user_name: 'Bob', status: 'cancelled', created_at: '2026-12-01T10:01:00Z' },
      { id: 12, user_id: 3, user_name: 'Cara', status: 'resolved', created_at: '2026-12-01T10:02:00Z' },
      { id: 13, user_id: 4, user_name: 'Dan', status: 'active', created_at: '2026-12-01T10:03:00Z' },
    ]);

    assert.equal(deduped.length, 2);
    assert.deepEqual(deduped.map((a) => a.id), [13, 10]);
    assert.equal(deduped[1].message, 'Updated');
  });

  it('supports multiple simultaneous SOS alerts on the map and filters invalid coordinates', () => {
    const markers = buildSosMapMarkers([
      {
        id: 101,
        user_id: 1,
        user_name: 'Alice',
        status: 'active',
        latitude: 15.2993,
        longitude: 74.124,
        message: 'Flat tire',
      },
      {
        id: 102,
        user_id: 2,
        user_name: 'Bob',
        status: 'active',
        latitude: 15.31,
        longitude: 74.15,
        message: 'Engine stall',
      },
      {
        id: 103,
        user_id: 3,
        user_name: 'Cara',
        status: 'active',
        latitude: null,
        longitude: null,
        message: 'No GPS fix',
      },
      {
        id: 104,
        user_id: 4,
        user_name: 'Dan',
        status: 'active',
        latitude: 0,
        longitude: 0,
      },
    ]);

    assert.equal(markers.length, 2);
    assert.deepEqual(markers[0].position, [15.31, 74.15]);
    assert.deepEqual(markers[1].position, [15.2993, 74.124]);
  });

  it('updates existing cached alert with latest server response including newer updated_at on acknowledgement', () => {
    const initial = [
      {
        id: 7,
        trip_id: 42,
        user_id: 2,
        user_name: 'Alice',
        status: 'active',
        updated_at: '2026-12-01T10:00:00Z',
        created_at: '2026-12-01T10:00:00Z',
      },
    ];

    const ackResponse = {
      id: 7,
      trip_id: 42,
      user_id: 2,
      user_name: 'Alice',
      status: 'active',
      updated_at: '2026-12-01T10:05:00Z',
      created_at: '2026-12-01T10:00:00Z',
    };

    const next = upsertSosAlert(initial, ackResponse);
    assert.equal(next.length, 1);
    assert.equal(next[0].updated_at, '2026-12-01T10:05:00Z');
  });

  it('removes cancelled or resolved alerts immediately via removeSosAlertById and upsertSosAlert', () => {
    const initial = [
      { id: 1, status: 'active', user_name: 'Alice' },
      { id: 2, status: 'active', user_name: 'Bob' },
    ];

    const afterRemove = removeSosAlertById(initial, 1);
    assert.deepEqual(afterRemove.map((a) => a.id), [2]);

    const afterResolveUpsert = upsertSosAlert(afterRemove, { id: 2, status: 'resolved' });
    assert.equal(afterResolveUpsert.length, 0);
  });

  it('classifies Postgres Changes payloads accurately', () => {
    assert.deepEqual(
      classifyPostgresSosChange({ eventType: 'INSERT', new: { id: 5, status: 'active' } }),
      { event: SOS_REALTIME_EVENTS.TRIGGERED, alertId: 5, isRemoval: false }
    );
    assert.deepEqual(
      classifyPostgresSosChange({ eventType: 'UPDATE', new: { id: 5, status: 'cancelled' } }),
      { event: SOS_REALTIME_EVENTS.CANCELLED, alertId: 5, isRemoval: true }
    );
    assert.deepEqual(
      classifyPostgresSosChange({ eventType: 'UPDATE', new: { id: 5, status: 'resolved' } }),
      { event: SOS_REALTIME_EVENTS.RESOLVED, alertId: 5, isRemoval: true }
    );
    assert.deepEqual(
      classifyPostgresSosChange({ eventType: 'DELETE', old: { id: 5 } }),
      { event: SOS_REALTIME_EVENTS.CANCELLED, alertId: 5, isRemoval: true }
    );
  });
});

describe('Supabase Realtime SOS receiver controller', () => {
  it('subscribes to trip-specific Broadcast and Postgres Changes channels and refetches on SUBSCRIBED', async () => {
    const supabase = createMockSupabase();
    const queryClient = createMockQueryClient();
    let fetchCount = 0;

    const controller = createSosRealtimeController({
      tripId: 42,
      supabaseClient: supabase,
      queryClient,
      fetchActiveSosApi: async (id) => {
        fetchCount += 1;
        assert.equal(id, 42);
        return {
          data: [
            {
              id: 55,
              trip_id: 42,
              user_id: 7,
              user_name: 'Ruhan',
              status: 'active',
              latitude: 15.3,
              longitude: 74.12,
              message: 'Need tow',
            },
          ],
        };
      },
    });

    await controller.start();
    assert.equal(supabase._channels.length, 1);
    const ch = supabase._channels[0];
    assert.equal(ch.topic, getSosChannelTopic(42));
    assert.deepEqual(ch.config, buildSosChannelConfig());
    assert.deepEqual(buildSosPostgresChangesConfig(42), {
      event: '*',
      schema: 'public',
      table: 'sos_alerts',
      filter: 'trip_id=eq.42',
    });

    // Simulate SUBSCRIBED + reconnect SUBSCRIBED
    ch._emitStatus('SUBSCRIBED');
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(fetchCount, 1);
    assert.equal(queryClient.getQueryData(getSosQueryKey(42)).length, 1);

    ch._emitStatus('CHANNEL_ERROR');
    assert.equal(controller.isConnected(), false);

    ch._emitStatus('SUBSCRIBED');
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(fetchCount, 2);
    assert.equal(controller.isConnected(), true);

    controller.dispose();
  });

  it('deduplicates duplicate Broadcast and Postgres Changes events for the same alert', async () => {
    const supabase = createMockSupabase();
    const queryClient = createMockQueryClient();
    let now = 10_000;
    let fetchCount = 0;

    const controller = createSosRealtimeController({
      tripId: 42,
      supabaseClient: supabase,
      queryClient,
      nowFn: () => now,
      fetchActiveSosApi: async () => {
        fetchCount += 1;
        return {
          data: [
            {
              id: 88,
              trip_id: 42,
              user_id: 3,
              user_name: 'Jay',
              status: 'active',
              latitude: 15.29,
              longitude: 74.11,
            },
          ],
        };
      },
    });

    await controller.start();

    // First Broadcast sos_triggered -> fetches once
    const first = await controller.handleBroadcastPayload({
      payload: { alert_id: 88, event: SOS_REALTIME_EVENTS.TRIGGERED },
    });
    assert.equal(first.handled, true);
    assert.equal(fetchCount, 1);

    // Duplicate Broadcast sos_triggered -> skipped
    const dupBroadcast = await controller.handleBroadcastPayload({
      payload: { alert_id: 88, event: SOS_REALTIME_EVENTS.TRIGGERED },
    });
    assert.equal(dupBroadcast.handled, false);
    assert.equal(dupBroadcast.reason, 'duplicate');
    assert.equal(fetchCount, 1);

    // Matching Postgres INSERT for the same alert_id -> reconciled/deduped without redundant fetch
    const pgDup = await controller.handlePostgresChange({
      eventType: 'INSERT',
      new: { id: 88, trip_id: 42, status: 'active' },
    });
    assert.equal(pgDup.handled, false);
    assert.equal(pgDup.reason, 'duplicate');
    assert.equal(fetchCount, 1);

    // Cache still has exactly 1 alert
    assert.equal(queryClient.getQueryData(getSosQueryKey(42)).length, 1);

    // After TTL passes, a new event triggers a fresh reconciliation
    now += 5000;
    const afterTtl = await controller.handleBroadcastPayload({
      payload: { alert_id: 88, event: SOS_REALTIME_EVENTS.TRIGGERED },
    });
    assert.equal(afterTtl.handled, true);
    assert.equal(fetchCount, 2);

    controller.dispose();
  });

  it('removes SOS markers immediately on cancellation and resolution', async () => {
    const supabase = createMockSupabase();
    const queryClient = createMockQueryClient();
    let serverAlerts = [
      { id: 1, trip_id: 42, user_id: 2, user_name: 'A', status: 'active', latitude: 15.1, longitude: 74.1 },
      { id: 2, trip_id: 42, user_id: 3, user_name: 'B', status: 'active', latitude: 15.2, longitude: 74.2 },
    ];

    const controller = createSosRealtimeController({
      tripId: 42,
      supabaseClient: supabase,
      queryClient,
      fetchActiveSosApi: async () => ({ data: serverAlerts }),
    });

    await controller.start();
    await controller.reconcileActiveAlerts();
    assert.equal(buildSosMapMarkers(queryClient.getQueryData(getSosQueryKey(42))).length, 2);

    // Cancel alert #1 via Broadcast — only removed after API confirms closure
    serverAlerts = [serverAlerts[1]];
    await controller.handleBroadcastPayload({
      payload: { alert_id: 1, event: SOS_REALTIME_EVENTS.CANCELLED },
    });
    let remaining = queryClient.getQueryData(getSosQueryKey(42));
    assert.deepEqual(remaining.map((a) => a.id), [2]);
    assert.equal(buildSosMapMarkers(remaining).length, 1);

    // Resolve alert #2 via Postgres Changes UPDATE — only removed after API confirms closure
    serverAlerts = [];
    await controller.handlePostgresChange({
      eventType: 'UPDATE',
      new: { id: 2, trip_id: 42, status: 'resolved' },
    });
    remaining = queryClient.getQueryData(getSosQueryKey(42));
    assert.equal(remaining.length, 0);
    assert.equal(buildSosMapMarkers(remaining).length, 0);

    controller.dispose();
  });

  it('recovers a missed refresh after the matching Realtime delivery was deduplicated', async () => {
    const queryClient = createMockQueryClient();
    const activeAlert = { id: 9, status: 'active', latitude: 15.25, longitude: 74.15 };
    let rejectFirstRead;
    let reads = 0;
    const controller = createSosRealtimeController({
      tripId: 42,
      userId: 4,
      queryClient,
      refreshRetryDelayMs: 0,
      fetchActiveSosApi: async () => {
        reads += 1;
        if (reads === 1) return new Promise((_, reject) => { rejectFirstRead = reject; });
        return { data: [activeAlert] };
      },
    });

    const broadcast = controller.handleBroadcastPayload({ alert_id: 9, event: SOS_REALTIME_EVENTS.TRIGGERED });
    const database = await controller.handlePostgresChange({
      eventType: 'INSERT',
      new: activeAlert,
    });
    assert.equal(database.reason, 'duplicate');
    rejectFirstRead(new Error('Temporary network timeout'));

    assert.equal((await broadcast).handled, true);
    assert.equal(reads, 2);
    const alerts = queryClient.getQueryData(getSosQueryKey(42, 4));
    assert.deepEqual(alerts, [activeAlert]);
    assert.equal(buildSosMapMarkers(alerts).length, 1);
    controller.dispose();
  });

  it('keeps SOS banner and map pin visible when closure broadcast arrives if server still shows active or refresh fails', async () => {
    const supabase = createMockSupabase();
    const queryClient = createMockQueryClient();
    const errors = [];
    const activeAlert = {
      id: 9,
      trip_id: 42,
      user_id: 4,
      user_name: 'Mira',
      status: 'active',
      latitude: 15.25,
      longitude: 74.15,
    };

    let mode = 'active';
    const controller = createSosRealtimeController({
      tripId: 42,
      supabaseClient: supabase,
      queryClient,
      refreshRetryDelayMs: 0,
      fetchActiveSosApi: async () => {
        if (mode === 'fail') throw new Error('Network timeout');
        if (mode === 'closed') return { data: [] };
        return { data: [activeAlert] };
      },
      onError: (err) => errors.push(err),
    });

    await controller.start();
    await controller.reconcileActiveAlerts();
    assert.equal(queryClient.getQueryData(getSosQueryKey(42)).length, 1);

    // 1. Closure broadcast arrives, but API refresh fails -> alert & pin MUST remain visible
    mode = 'fail';
    const failedResult = await controller.handleBroadcastPayload({
      payload: { alert_id: 9, event: SOS_REALTIME_EVENTS.RESOLVED },
    });
    assert.equal(failedResult.handled, false);
    assert.equal(failedResult.reason, 'refresh_failed');
    assert.equal(errors.length, 1);
    assert.equal(queryClient.getQueryData(getSosQueryKey(42)).length, 1);
    assert.equal(buildSosMapMarkers(queryClient.getQueryData(getSosQueryKey(42))).length, 1);

    // 2. Repeated closure broadcast while server still reports active -> still visible
    mode = 'active';
    await controller.handleBroadcastPayload({
      payload: { alert_id: 9, event: SOS_REALTIME_EVENTS.RESOLVED },
    });
    assert.equal(queryClient.getQueryData(getSosQueryKey(42)).length, 1);

    // 3. After TTL, server confirms closure -> alert & pin removed
    const controllerConfirm = createSosRealtimeController({
      tripId: 43,
      supabaseClient: supabase,
      queryClient,
      fetchActiveSosApi: async () => ({ data: mode === 'closed' ? [] : [activeAlert] }),
    });
    await controllerConfirm.start();
    mode = 'active';
    await controllerConfirm.reconcileActiveAlerts();
    assert.equal(queryClient.getQueryData(getSosQueryKey(43)).length, 1);
    mode = 'closed';
    await controllerConfirm.handleBroadcastPayload({
      payload: { alert_id: 9, event: SOS_REALTIME_EVENTS.RESOLVED },
    });
    assert.equal(queryClient.getQueryData(getSosQueryKey(43)).length, 0);
    assert.equal(buildSosMapMarkers(queryClient.getQueryData(getSosQueryKey(43))).length, 0);

    controller.dispose();
    controllerConfirm.dispose();
  });

  it('cleans up subscription on trip switch/unmount and handles API errors safely', async () => {
    const supabase = createMockSupabase();
    const queryClient = createMockQueryClient();
    const errors = [];

    const controller1 = createSosRealtimeController({
      tripId: 10,
      refreshRetryDelayMs: 0,
      supabaseClient: supabase,
      queryClient,
      fetchActiveSosApi: async () => {
        throw new Error('500 Server Error');
      },
      onError: (err) => errors.push(err),
    });

    await controller1.start();
    await controller1.reconcileActiveAlerts();
    assert.equal(errors.length, 1);

    // Dispose simulates trip switch or unmount
    controller1.dispose();
    assert.equal(supabase._removedChannels.length, 1);
    assert.equal(controller1.getChannel(), null);

    // Events after dispose are ignored
    const afterDispose = await controller1.handleBroadcastPayload({
      payload: { alert_id: 99, event: SOS_REALTIME_EVENTS.TRIGGERED },
    });
    assert.equal(afterDispose.handled, false);
    assert.equal(afterDispose.reason, 'disposed');

    // New trip gets its own channel
    const controller2 = createSosRealtimeController({
      tripId: 20,
      supabaseClient: supabase,
      queryClient,
      fetchActiveSosApi: async () => ({ data: [] }),
    });
    await controller2.start();
    assert.equal(supabase._channels[1].topic, 'sos-alerts:20');
    controller2.dispose();
    assert.equal(supabase._removedChannels.length, 2);
  });
});
