import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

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
  extractSosCoordinates,
  extractFreshSosCoordinates,
  SOS_GPS_MAX_AGE_MS,
  buildSosSmsDraft,
  buildFreshSosSmsDraft,
  dispatchServerConfirmedSos,
  publishSosRealtimeEvent,
  createSosSiren,
  createSosTriggerController,
} from './sosSender.js';

function createFakeTimers() {
  let currentNow = 10_000;
  let nextId = 1;
  const tasks = new Map();

  const setTimeoutFn = (fn, delay) => {
    const id = nextId++;
    tasks.set(id, { id, fn, runAt: currentNow + delay, interval: null, active: true });
    return id;
  };

  const clearTimeoutFn = (id) => {
    tasks.delete(id);
  };

  const setIntervalFn = (fn, delay) => {
    const id = nextId++;
    tasks.set(id, { id, fn, runAt: currentNow + delay, interval: delay, active: true });
    return id;
  };

  const clearIntervalFn = (id) => {
    tasks.delete(id);
  };

  const advanceBy = (ms) => {
    const target = currentNow + ms;
    while (true) {
      let earliest = null;
      for (const task of tasks.values()) {
        if (task.runAt <= target && (!earliest || task.runAt < earliest.runAt)) {
          earliest = task;
        }
      }
      if (!earliest) break;
      currentNow = earliest.runAt;
      if (!tasks.has(earliest.id)) continue;
      if (earliest.interval === null) {
        tasks.delete(earliest.id);
      } else {
        earliest.runAt = currentNow + earliest.interval;
      }
      earliest.fn();
    }
    currentNow = target;
  };

  return {
    nowFn: () => currentNow,
    setTimeoutFn,
    clearTimeoutFn,
    setIntervalFn,
    clearIntervalFn,
    advanceBy,
    activeTimerCount: () => tasks.size,
  };
}

describe('SOS sender trigger controller (2s hold + 5s cancel window)', () => {
  it('rejects a short tap (<2000ms) and clears timers cleanly', () => {
    const timers = createFakeTimers();
    let triggerCount = 0;

    const controller = createSosTriggerController({
      ...timers,
      onTriggerReady: () => {
        triggerCount += 1;
      },
    });

    controller.startHold();
    assert.equal(controller.getState().phase, 'holding');

    timers.advanceBy(SOS_HOLD_DURATION_MS - 100);
    controller.releaseHold();

    const state = controller.getState();
    assert.equal(state.phase, 'idle');
    assert.equal(state.shortTapRejected, true);
    assert.equal(state.holdProgress, 0);
    assert.equal(timers.activeTimerCount(), 0);

    timers.advanceBy(10_000);
    assert.equal(triggerCount, 0);
  });

  it('arms into 5s cancel countdown after 2s hold and cancels cleanly within 5s', () => {
    const timers = createFakeTimers();
    let triggerCount = 0;

    const controller = createSosTriggerController({
      ...timers,
      onTriggerReady: () => {
        triggerCount += 1;
      },
    });

    controller.startHold();
    timers.advanceBy(SOS_HOLD_DURATION_MS);

    assert.equal(controller.getState().phase, 'countdown');
    assert.equal(controller.getState().cancelRemainingMs, SOS_CANCEL_WINDOW_MS);

    timers.advanceBy(2500);
    assert.equal(controller.getState().cancelRemainingMs, 2500);

    const cancelled = controller.cancelCountdown();
    assert.equal(cancelled, true);
    assert.equal(controller.getState().phase, 'cancelled');
    assert.equal(timers.activeTimerCount(), 0);

    timers.advanceBy(10_000);
    assert.equal(triggerCount, 0);
  });

  it('dispatches exactly once after the 5s cancel window elapses', () => {
    const timers = createFakeTimers();
    let triggerCount = 0;

    const controller = createSosTriggerController({
      ...timers,
      onTriggerReady: () => {
        triggerCount += 1;
      },
    });

    controller.startHold();
    timers.advanceBy(SOS_HOLD_DURATION_MS + SOS_CANCEL_WINDOW_MS);

    assert.equal(triggerCount, 1);
    assert.equal(controller.getState().phase, 'sending');
    assert.equal(timers.activeTimerCount(), 0);
  });

  it('supports immediate send during countdown without duplicate dispatches', () => {
    const timers = createFakeTimers();
    let triggerCount = 0;

    const controller = createSosTriggerController({
      ...timers,
      onTriggerReady: () => {
        triggerCount += 1;
      },
    });

    controller.startHold();
    timers.advanceBy(SOS_HOLD_DURATION_MS);
    assert.equal(controller.sendImmediately(), true);
    assert.equal(controller.sendImmediately(), false);

    timers.advanceBy(SOS_CANCEL_WINDOW_MS + 1000);
    assert.equal(triggerCount, 1);
  });

  it('clears all pending timers on dispose()', () => {
    const timers = createFakeTimers();
    const controller = createSosTriggerController(timers);

    controller.startHold();
    assert.ok(timers.activeTimerCount() > 0);
    controller.dispose();
    assert.equal(timers.activeTimerCount(), 0);
  });
});

describe('Offline SOS SMS draft and coordinate extraction', () => {
  it('validates real GPS coordinates and rejects placeholders', () => {
    assert.deepEqual(extractSosCoordinates({ latitude: 15.2993, longitude: 74.124 }), {
      latitude: 15.2993,
      longitude: 74.124,
    });
    assert.equal(extractSosCoordinates({ latitude: 0, longitude: 0 }), null);
    assert.equal(extractSosCoordinates({ latitude: null, longitude: 74.12 }), null);
    assert.equal(extractSosCoordinates({ latitude: 95, longitude: 74.12 }), null);
  });

  it('formats SMS draft with GPS coordinates and maps link', () => {
    const draft = buildSosSmsDraft({
      tripId: 7,
      tripTitle: 'Goa Monsoon Drive',
      senderName: 'Ruhan',
      latitude: 15.29931,
      longitude: 74.12402,
      message: 'Flat tire on NH66',
    });

    assert.equal(draft.hasCoordinates, true);
    assert.equal(draft.formattedCoordinates, '15.29931, 74.12402');
    assert.match(draft.body, /EMERGENCY SOS — Goa Monsoon Drive/);
    assert.match(draft.body, /From: Ruhan/);
    assert.match(draft.body, /Flat tire on NH66/);
    assert.match(draft.body, /https:\/\/maps\.google\.com\/\?q=15\.29931,74\.12402/);
    assert.ok(draft.smsUri.startsWith('sms:?body='));
  });

  it('revalidates GPS at SMS-app opening time and never carries an expired cached fix into the URI', () => {
    const clickTime = Date.parse('2026-12-02T12:00:00Z');
    const expiredFix = {
      latitude: 15.2993,
      longitude: 74.124,
      recorded_at: new Date(clickTime - SOS_GPS_MAX_AGE_MS - 1).toISOString(),
    };
    const freshFix = {
      latitude: 23.0225,
      longitude: 72.5714,
      recorded_at: new Date(clickTime - 1_000).toISOString(),
    };

    const draft = buildFreshSosSmsDraft({
      locations: [expiredFix, freshFix],
      now: clickTime,
      tripId: 7,
      tripTitle: 'Ahmedabad Trip',
    });

    assert.deepEqual(draft.location, {
      latitude: 23.0225,
      longitude: 72.5714,
      recorded_at: freshFix.recorded_at,
    });
    assert.equal(draft.hasCoordinates, true);
    assert.match(decodeURIComponent(draft.smsUri), /23\.02250, 72\.57140/);
    assert.doesNotMatch(decodeURIComponent(draft.smsUri), /15\.29930, 74\.12400/);

    const staleOnlyDraft = buildFreshSosSmsDraft({
      locations: [expiredFix],
      now: clickTime,
      tripId: 7,
    });
    assert.equal(staleOnlyDraft.location, null);
    assert.equal(staleOnlyDraft.hasCoordinates, false);
    assert.match(staleOnlyDraft.body, /GPS: Coordinates unavailable/);
  });

  it('builds safe fallback SMS text when coordinates are unavailable', () => {
    const draft = buildSosSmsDraft({ tripId: 7, tripTitle: 'Goa Run', senderName: 'Ruhan' });
    assert.equal(draft.hasCoordinates, false);
    assert.equal(draft.formattedCoordinates, null);
    assert.match(draft.body, /GPS: Coordinates unavailable/);
  });

  it('rejects expired, missing-timestamp, or invalid GPS fixes in extractFreshSosCoordinates and SMS drafts', () => {
    const now = Date.parse('2026-12-02T12:00:00Z');
    const freshTs = new Date(now - 15_000).toISOString();
    const expiredTs = new Date(now - SOS_GPS_MAX_AGE_MS - 1_000).toISOString();

    // Fresh fix accepted
    const fresh = extractFreshSosCoordinates(
      { latitude: 15.2993, longitude: 74.124, recorded_at: freshTs },
      { now }
    );
    assert.deepEqual(fresh, {
      latitude: 15.2993,
      longitude: 74.124,
      recorded_at: freshTs,
    });

    // Expired fix rejected
    assert.equal(
      extractFreshSosCoordinates(
        { latitude: 15.2993, longitude: 74.124, recorded_at: expiredTs },
        { now }
      ),
      null
    );

    // Missing timestamp or invalid timestamp rejected
    assert.equal(
      extractFreshSosCoordinates({ latitude: 15.2993, longitude: 74.124 }, { now }),
      null
    );
    assert.equal(
      extractFreshSosCoordinates(
        { latitude: 15.2993, longitude: 74.124, recorded_at: 'invalid-date' },
        { now }
      ),
      null
    );

    // SMS draft omits expired GPS coordinates
    const staleDraft = buildSosSmsDraft({
      tripId: 7,
      tripTitle: 'Goa Run',
      senderName: 'Jay',
      location: { latitude: 15.2993, longitude: 74.124, recorded_at: expiredTs },
      now,
    });
    assert.equal(staleDraft.hasCoordinates, false);
    assert.equal(staleDraft.formattedCoordinates, null);
    assert.match(staleDraft.body, /GPS: Coordinates unavailable/);
  });
});

describe('Server-confirmed SOS dispatch & siren helper', () => {
  it('configures a private SOS Realtime channel with server broadcast ack and postgres_changes filter', () => {
    assert.equal(getSosChannelTopic(42), 'sos-alerts:42');
    assert.deepEqual(buildSosChannelConfig(), {
      config: {
        private: true,
        broadcast: { ack: true, self: false },
      },
    });
    assert.deepEqual(buildSosPostgresChangesConfig(42), {
      event: '*',
      schema: 'public',
      table: 'sos_alerts',
      filter: 'trip_id=eq.42',
    });
  });

  it('formats accurate dispatch confirmation reflecting API save vs server ack only', () => {
    const ackMsg = formatSosDispatchFeedback(99, true);
    assert.match(ackMsg, /SOS #99 saved/);
    assert.match(ackMsg, /acknowledged by server/i);
    assert.doesNotMatch(ackMsg, /members notified/i);

    const skippedMsg = formatSosDispatchFeedback(99, false);
    assert.match(skippedMsg, /SOS #99 saved/);
    assert.match(skippedMsg, /failed or was skipped/i);
  });

  it('syncs Supabase Realtime auth token safely', async () => {
    let appliedToken = null;
    const ok = await syncRealtimeAuthFromSupabase({
      auth: { getSession: async () => ({ data: { session: { access_token: 'jwt-123' } } }) },
      realtime: {
        setAuth: async (t) => {
          appliedToken = t;
        },
      },
    });
    assert.equal(ok, true);
    assert.equal(appliedToken, 'jwt-123');
    assert.equal(await syncRealtimeAuthFromSupabase(null), false);
  });

  it('broadcasts ONLY alert_id and event over private Realtime after backend accepts and confirms delivery', async () => {
    const sentEvents = [];
    const channel = {
      send: async (msg) => {
        sentEvents.push(msg);
        return 'ok';
      },
    };

    const result = await dispatchServerConfirmedSos({
      tripId: 42,
      payload: { latitude: 15.3, longitude: 74.12, message: 'Sensitive emergency note' },
      submitSosApi: async () => ({
        data: {
          id: 99,
          trip_id: 42,
          user_id: 5,
          user_name: 'Ruhan',
          status: 'active',
          latitude: 15.3,
          longitude: 74.12,
          message: 'Sensitive emergency note',
        },
      }),
      channel,
      isRealtimeConnected: true,
    });

    assert.equal(result.alert.id, 99);
    assert.equal(result.broadcastConfirmed, true);
    assert.equal(sentEvents.length, 1);
    assert.equal(sentEvents[0].event, SOS_REALTIME_EVENTS.TRIGGERED);
    assert.deepEqual(sentEvents[0].payload, {
      alert_id: 99,
      event: SOS_REALTIME_EVENTS.TRIGGERED,
    });
    assert.equal('latitude' in sentEvents[0].payload, false);
    assert.equal('longitude' in sentEvents[0].payload, false);
    assert.equal('message' in sentEvents[0].payload, false);
  });

  it('marks broadcastConfirmed=false when Realtime is disconnected or send fails/times out', async () => {
    const disconnectedResult = await dispatchServerConfirmedSos({
      tripId: 42,
      payload: { message: 'Need help' },
      submitSosApi: async () => ({ data: { id: 101, trip_id: 42, user_id: 5, status: 'active' } }),
      channel: { send: async () => 'ok' },
      isRealtimeConnected: false,
    });
    assert.equal(disconnectedResult.alert.id, 101);
    assert.equal(disconnectedResult.broadcastConfirmed, false);

    const timedOutResult = await dispatchServerConfirmedSos({
      tripId: 42,
      payload: { message: 'Need help' },
      submitSosApi: async () => ({ data: { id: 102, trip_id: 42, user_id: 5, status: 'active' } }),
      channel: { send: async () => 'timed out' },
      isRealtimeConnected: true,
    });
    assert.equal(timedOutResult.alert.id, 102);
    assert.equal(timedOutResult.broadcastConfirmed, false);
  });

  it('fetches authorized alert details on minimal broadcast receipt instead of trusting payload data', async () => {
    let fetchedTripId = null;
    const res = await handlePrivateSosBroadcast({
      tripId: 42,
      payload: { alert_id: 99, event: SOS_REALTIME_EVENTS.TRIGGERED },
      fetchActiveSosApi: async (id) => {
        fetchedTripId = id;
        return { data: [{ id: 99, message: 'From API' }] };
      },
    });
    assert.equal(fetchedTripId, 42);
    assert.equal(res.fetched, true);
    assert.equal(res.alerts[0].id, 99);

    const skipped = await handlePrivateSosBroadcast({
      tripId: 42,
      payload: {},
      fetchActiveSosApi: async () => {
        throw new Error('should not be called');
      },
    });
    assert.equal(skipped.fetched, false);

    const unknownEvent = await handlePrivateSosBroadcast({
      tripId: 42,
      payload: { alert_id: 99, event: 'unknown_event' },
      fetchActiveSosApi: async () => {
        throw new Error('should not be called');
      },
    });
    assert.equal(unknownEvent.fetched, false);
  });

  it('never broadcasts if backend rejects or fails', async () => {
    const sentEvents = [];
    const channel = {
      send: async (msg) => {
        sentEvents.push(msg);
        return 'ok';
      },
    };

    await assert.rejects(() =>
      dispatchServerConfirmedSos({
        tripId: 42,
        payload: { message: 'Offline test' },
        submitSosApi: async () => {
          throw new Error('Network Error');
        },
        channel,
        isRealtimeConnected: true,
      })
    );

    assert.equal(sentEvents.length, 0);
    assert.equal(await publishSosRealtimeEvent(channel, SOS_REALTIME_EVENTS.CANCELLED, { id: 1 }, false), false);
  });

  it('starts and stops Web Audio siren cleanly and tolerates missing AudioContext', () => {
    const noAudioSiren = createSosSiren({ AudioContextClass: null });
    assert.equal(noAudioSiren.start(), false);
    assert.equal(noAudioSiren.isPlaying(), false);

    let stopped = false;
    let closed = false;
    class FakeAudioContext {
      constructor() {
        this.state = 'running';
        this.destination = {};
      }
      createOscillator() {
        return {
          type: 'sine',
          frequency: { value: 440 },
          connect: () => {},
          start: () => {},
          stop: () => {
            stopped = true;
          },
          disconnect: () => {},
        };
      }
      createGain() {
        return {
          gain: { value: 0 },
          connect: () => {},
          disconnect: () => {},
        };
      }
      close() {
        closed = true;
      }
    }

    const timers = createFakeTimers();
    const siren = createSosSiren({
      AudioContextClass: FakeAudioContext,
      ...timers,
    });
    assert.equal(siren.start(), true);
    assert.equal(siren.isPlaying(), true);
    timers.advanceBy(500);
    siren.stop();
    assert.equal(siren.isPlaying(), false);
    assert.equal(stopped, true);
    assert.equal(closed, true);
    assert.equal(timers.activeTimerCount(), 0);
  });
});
