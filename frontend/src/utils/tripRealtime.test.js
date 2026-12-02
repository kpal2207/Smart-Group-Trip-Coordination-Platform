import assert from 'node:assert/strict';
import test from 'node:test';
import { areaQueryPredicate, subscribeToTripRealtime, tripChangeQueryKeys, tripQueryKey } from './tripRealtime.js';

function realtimeMock() {
  const state = { name: null, options: null, handlers: [], removed: [], onStatus: null };
  const supabase = {
    channel(name, options) {
      state.name = name;
      state.options = options;
      const channel = {
        on(type, filter, callback) {
          state.handlers.push({ type, filter, callback });
          return channel;
        },
        subscribe(callback) {
          state.onStatus = callback;
          return channel;
        },
      };
      state.channel = channel;
      return channel;
    },
    removeChannel(channel) {
      state.removed.push(channel);
      return Promise.resolve('ok');
    },
  };
  return { supabase, state };
}

test('Realtime refreshes only the user-scoped trip query on subscribe and row events', () => {
  const { supabase, state } = realtimeMock();
  const invalidated = [];
  const queryClient = { invalidateQueries: ({ queryKey }) => invalidated.push(queryKey) };
  subscribeToTripRealtime({ supabase, tripId: '42', userId: 17, queryClient });

  assert.equal(state.name, 'trip-lifecycle:42');
  assert.equal(state.options?.config?.private, true);
  assert.deepEqual(tripQueryKey('42', 17), ['trip', '42', 17]);
  state.onStatus('SUBSCRIBED');
  state.onStatus('CHANNEL_ERROR');
  state.onStatus('SUBSCRIBED'); // Supabase successfully rejoined after a transient disconnect.
  assert.equal(state.handlers.length, 1);
  assert.equal(state.handlers[0].type, 'broadcast');
  assert.deepEqual(state.handlers[0].filter, { event: 'trip_changed' });
  state.handlers[0].callback({ payload: { trip_id: 42, reason: 'updated' } });
  assert.deepEqual(invalidated, [
    ['trip', '42', 17],
    ['trip', '42', 17],
    ['trip', '42', 17],
  ]);
});

test('Realtime cleanup removes the old channel and a replacement subscription supports reconnect', () => {
  const first = realtimeMock();
  const second = realtimeMock();
  const queryClient = { invalidateQueries() {} };
  const cleanup = subscribeToTripRealtime({
    supabase: first.supabase,
    tripId: 42,
    userId: 17,
    queryClient,
  });
  assert.equal(cleanup.channel, first.state.channel);
  cleanup();
  assert.deepEqual(first.state.removed, [first.state.channel]);

  subscribeToTripRealtime({ supabase: second.supabase, tripId: 42, userId: 17, queryClient });
  second.state.onStatus('SUBSCRIBED');
  assert.equal(second.state.name, 'trip-lifecycle:42');
});

test('membership changes also refresh the roster, RSVPs and trip list', () => {
  assert.deepEqual(tripChangeQueryKeys('42', 17, 'members_changed'), [
    ['trip', '42', 17], ['trip-members', '42'], ['tripRsvpSummary', '42'], ['myTrips', 17],
  ]);
  assert.deepEqual(tripChangeQueryKeys('42', 17, 'ended'), [['trip', '42', 17], ['myTrips', 17]]);
  assert.deepEqual(tripChangeQueryKeys('42', 17, 'updated'), [['trip', '42', 17]]);
});

test('the lifecycle channel only listens for server broadcasts', () => {
  const { supabase, state } = realtimeMock();
  subscribeToTripRealtime({ supabase, tripId: 9, userId: 1, queryClient: { invalidateQueries() {} } });
  assert.ok(state.handlers.every(({ type }) => type === 'broadcast'));
});

test('area changes refetch only that area for this trip, whatever the id type', () => {
  const { supabase, state } = realtimeMock();
  const calls = [];
  subscribeToTripRealtime({ supabase, tripId: '42', userId: 17, queryClient: { invalidateQueries: (arg) => calls.push(arg) } });
  state.handlers[0].callback({ payload: { trip_id: 42, reason: 'collaboration' } });
  assert.equal(calls.length, 1);
  const { predicate } = calls[0];
  assert.equal(predicate({ queryKey: ['trip-chat', 42, 17] }), true);
  assert.equal(predicate({ queryKey: ['trip-polls', '42', 17] }), true);
  assert.equal(predicate({ queryKey: ['trip-chat', 43, 17] }), false);
  assert.equal(predicate({ queryKey: ['trip-files', 42, 17] }), false);
  assert.equal(areaQueryPredicate(42, 'unknown-area'), null);
});
