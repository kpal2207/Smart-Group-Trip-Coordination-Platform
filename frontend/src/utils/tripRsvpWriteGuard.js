export const OFFLINE_RSVP_READ_ONLY_MESSAGE =
  'RSVP and deadline changes are unavailable in offline read-only mode. Reconnect to make changes.';

export async function runTripRsvpWrite({ isReadOnly, action }) {
  if (isReadOnly) throw new Error(OFFLINE_RSVP_READ_ONLY_MESSAGE);
  if (typeof action !== 'function') throw new TypeError('A write action is required.');
  return action();
}
