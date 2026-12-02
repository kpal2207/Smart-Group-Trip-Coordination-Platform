/**
 * Download a trip file. Files in private Supabase Storage are fetched through a
 * short-lived signed link the backend issues after its membership check; files
 * kept in the database (the server answers 409 for a link) stream through the API.
 */
const SIGNED_LINK_ORIGIN_PATH = '/storage/v1/object/sign/';

export function isSignedStorageLink(url, supabaseUrl) {
  if (typeof url !== 'string' || !supabaseUrl) return false;
  try {
    const link = new URL(url);
    const expected = new URL(supabaseUrl);
    return link.protocol === 'https:' && link.origin === expected.origin && link.pathname.startsWith(SIGNED_LINK_ORIGIN_PATH);
  } catch {
    return false;
  }
}

export async function downloadTripFileWithBestRoute({ getLink, downloadThroughApi, openLink, saveBlob, supabaseUrl, filename }) {
  try {
    const { data } = await getLink();
    if (isSignedStorageLink(data?.url, supabaseUrl)) {
      openLink(data.url);
      return 'link';
    }
  } catch (error) {
    if (error?.response?.status !== 409) throw error;
  }
  const { data } = await downloadThroughApi();
  saveBlob(data, filename);
  return 'api';
}
