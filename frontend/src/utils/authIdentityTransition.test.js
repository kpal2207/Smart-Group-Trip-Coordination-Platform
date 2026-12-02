import assert from 'node:assert/strict';
import test from 'node:test';
import { createIdentityTransitionQueue, transitionPrivateIdentity } from './authIdentityTransition.js';

function setup(cleanup = async () => {}) {
  const calls = [];
  return {
    calls,
    queryClient: {
      async cancelQueries() { calls.push('cancel-queries'); },
      clear() { calls.push('clear-query-cache'); },
    },
    cache: {
      async clearUser(userId) {
        calls.push(`clear-user-${userId}`);
        await cleanup(userId);
      },
    },
  };
}

test('account switching hides identity, cancels requests, and clears previous cache', async () => {
  const s = setup();
  await transitionPrivateIdentity({
    previousUserId: 17,
    nextUserId: 18,
    queryClient: s.queryClient,
    cache: s.cache,
    onIdentityCleared: () => s.calls.push('hide-identity'),
  });
  assert.deepEqual(s.calls, [
    'hide-identity',
    'cancel-queries',
    'clear-query-cache',
    'clear-user-17',
  ]);
});

test('logout clears the previous account cache', async () => {
  const s = setup();
  await transitionPrivateIdentity({
    previousUserId: 17,
    nextUserId: null,
    queryClient: s.queryClient,
    cache: s.cache,
  });
  assert.ok(s.calls.includes('clear-user-17'));
});

test('IndexedDB cleanup failure propagates after old identity is hidden', async () => {
  const s = setup(async () => { throw new Error('IndexedDB delete failed'); });
  let visibleIdentity = 'user-17';
  await assert.rejects(
    transitionPrivateIdentity({
      previousUserId: 17,
      nextUserId: 18,
      queryClient: s.queryClient,
      cache: s.cache,
      onIdentityCleared: () => { visibleIdentity = null; },
    }),
    /IndexedDB delete failed/
  );
  assert.equal(visibleIdentity, null);
  assert.ok(s.calls.includes('clear-query-cache'));
});

test('same identity does not trigger cleanup', async () => {
  const s = setup();
  assert.equal(await transitionPrivateIdentity({
    previousUserId: 17,
    nextUserId: 17,
    queryClient: s.queryClient,
    cache: s.cache,
  }), false);
  assert.deepEqual(s.calls, []);
});


test('same-user online/offline trust transition cancels queries but preserves saved trip snapshots', async () => {
  const s = setup();
  await transitionPrivateIdentity({
    previousUserId: 17,
    nextUserId: 17,
    queryClient: s.queryClient,
    cache: s.cache,
    forceReset: true,
  });
  assert.deepEqual(s.calls, ['cancel-queries', 'clear-query-cache']);
});


test('a second identity transition cannot overtake pending cache deletion', async () => {
  const enqueue = createIdentityTransitionQueue();
  const calls = [];
  let releaseCleanup;
  const cleanup = new Promise((resolve) => { releaseCleanup = resolve; });

  const first = enqueue(async () => {
    calls.push('cleanup-started');
    await cleanup;
    calls.push('cleanup-finished');
  });
  const second = enqueue(() => { calls.push('next-account-installed'); });

  await Promise.resolve();
  assert.deepEqual(calls, ['cleanup-started']);
  releaseCleanup();
  await Promise.all([first, second]);
  assert.deepEqual(calls, ['cleanup-started', 'cleanup-finished', 'next-account-installed']);
});

test('a rejected cleanup does not prevent the next queued transition from retrying', async () => {
  const enqueue = createIdentityTransitionQueue();
  const first = enqueue(() => { throw new Error('IndexedDB unavailable'); });
  const second = enqueue(() => 'retry ran');
  await assert.rejects(first, /IndexedDB unavailable/);
  assert.equal(await second, 'retry ran');
});
