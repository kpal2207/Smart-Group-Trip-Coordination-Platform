import assert from 'node:assert/strict';
import test from 'node:test';
import { runTripRsvpWrite, OFFLINE_RSVP_READ_ONLY_MESSAGE } from './tripRsvpWriteGuard.js';

const offlineWriteKinds = ['RSVP submission', 'deadline save', 'deadline clear'];

for (const label of offlineWriteKinds) {
  test(`${label} is blocked in offline read-only mode before its API callback runs`, async () => {
    let apiCalls = 0;
    await assert.rejects(
      runTripRsvpWrite({ isReadOnly: true, action: async () => { apiCalls += 1; } }),
      { message: OFFLINE_RSVP_READ_ONLY_MESSAGE }
    );
    assert.equal(apiCalls, 0);
  });
}

test('RSVP writes are allowed after leaving offline read-only mode', async () => {
  let apiCalls = 0;
  const result = await runTripRsvpWrite({
    isReadOnly: false,
    action: async () => { apiCalls += 1; return 'saved'; },
  });
  assert.equal(result, 'saved');
  assert.equal(apiCalls, 1);
});
