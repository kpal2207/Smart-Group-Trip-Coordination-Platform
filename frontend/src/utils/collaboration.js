/** Shared helpers for the collaboration board (chat, notes, links, polls). */

export const safeHostname = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
};

export const requestErrorText = (error, fallback) => {
  const detail = error?.response?.data?.detail;
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail) && detail[0]?.msg) return String(detail[0].msg).replace(/^Value error, /, '');
  return fallback;
};

/** Notes column shows posts with text; Links shows every post with a URL. */
export const splitPosts = (posts = []) => ({
  notes: posts.filter((post) => post.body),
  links: posts.filter((post) => post.url),
});
