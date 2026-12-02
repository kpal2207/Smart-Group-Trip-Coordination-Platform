/**
 * Resolve the Axios baseURL from Vite environment variables.
 *
 * - An explicit non-empty VITE_API_URL is used as-is.
 * - A blank VITE_API_URL ("") intentionally resolves to "" (same origin).
 * - When VITE_API_URL is undefined, fall back to localhost only in dev mode.
 */
export function resolveApiBaseUrl(env) {
  const raw = env?.VITE_API_URL;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed === '') {
      return '';
    }
    return trimmed;
  }
  if (env?.DEV || env?.MODE === 'development') {
    return 'http://localhost:8000';
  }
  return '';
}
