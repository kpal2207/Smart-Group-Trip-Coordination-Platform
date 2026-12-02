import assert from 'node:assert/strict';
import test from 'node:test';
import { subscribeToTripRealtime, tripQueryKey } from './tripRealtime.js';

function realtimeMock() {
  const state = { name: null, handlers: [], removed: [], onStatus: null };
  const supabase = {
    channel(name) {
      state.name = name;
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
  assert.deepEqual(tripQueryKey('42', 17), ['trip', '42', 17]);
  state.onStatus('SUBSCRIBED');
  state.onStatus('CHANNEL_ERROR');
  state.onStatus('SUBSCRIBED'); // Supabase successfully rejoined after a transient disconnect.
  state.handlers[0].callback();
  state.handlers[1].callback();
  assert.deepEqual(invalidated, [
    ['trip', '42', 17],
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
