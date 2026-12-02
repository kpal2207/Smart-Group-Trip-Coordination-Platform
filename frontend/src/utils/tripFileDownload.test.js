import assert from 'node:assert/strict';
import test from 'node:test';
import { downloadTripFileWithBestRoute, isSignedStorageLink } from './tripFileDownload.js';

const SUPABASE = 'https://project.supabase.co';
const SIGNED = `${SUPABASE}/storage/v1/object/sign/trip-files/trips/1/abc?token=t&download=a.pdf`;

function harness({ link, linkError }) {
  const calls = [];
  return {
    calls,
    args: {
      supabaseUrl: SUPABASE,
      filename: 'a.pdf',
      getLink: async () => { if (linkError) throw linkError; return { data: link }; },
      downloadThroughApi: async () => { calls.push('api'); return { data: 'blob' }; },
      openLink: (url) => calls.push(['open', url]),
      saveBlob: (data, name) => calls.push(['save', data, name]),
    },
  };
}

test('storage files open the signed link', async () => {
  const { calls, args } = harness({ link: { url: SIGNED, expires_in: 60 } });
  assert.equal(await downloadTripFileWithBestRoute(args), 'link');
  assert.deepEqual(calls, [['open', SIGNED]]);
});

test('database files fall back to the API download on 409', async () => {
  const { calls, args } = harness({ linkError: { response: { status: 409 } } });
  assert.equal(await downloadTripFileWithBestRoute(args), 'api');
  assert.deepEqual(calls, ['api', ['save', 'blob', 'a.pdf']]);
});

test('other link errors are surfaced, not hidden by a fallback', async () => {
  const { calls, args } = harness({ linkError: { response: { status: 404 } } });
  await assert.rejects(downloadTripFileWithBestRoute(args));
  assert.deepEqual(calls, []);
});

test('links that are not our Supabase signed URLs are never opened', async () => {
  for (const url of ['https://evil.example/storage/v1/object/sign/x', `http://project.supabase.co/storage/v1/object/sign/x`,
    `${SUPABASE}/storage/v1/object/public/x`, 'javascript:alert(1)', null]) {
    assert.equal(isSignedStorageLink(url, SUPABASE), false, String(url));
    const { calls, args } = harness({ link: { url } });
    assert.equal(await downloadTripFileWithBestRoute(args), 'api');
    assert.deepEqual(calls[0], 'api');
  }
});
