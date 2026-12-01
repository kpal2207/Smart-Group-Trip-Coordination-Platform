export const OFFLINE_READ_ONLY_KEY = 'convoysync:offline-read-only';

export function isBackendApiReadOnly(storage) {
  if (!storage || typeof storage.getItem !== 'function') return false;
  return storage.getItem(OFFLINE_READ_ONLY_KEY) === 'true';
}
