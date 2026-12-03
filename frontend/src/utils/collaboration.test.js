import test from 'node:test';
import assert from 'node:assert/strict';
import { requestErrorText, safeHostname, splitPosts } from './collaboration.js';

test('posts split into notes and links without losing link-only or mixed posts', () => {
  const posts = [
    { id: 1, body: 'Pack rain jackets', url: null },
    { id: 2, body: null, url: 'https://safetravel.is' },
    { id: 3, body: 'Road status', url: 'https://www.umferdin.is/en' },
  ];
  const { notes, links } = splitPosts(posts);
  assert.deepEqual(notes.map((p) => p.id), [1, 3]);
  assert.deepEqual(links.map((p) => p.id), [2, 3]);
  assert.deepEqual(splitPosts(), { notes: [], links: [] });
});

test('hostname and error helpers', () => {
  assert.equal(safeHostname('https://www.umferdin.is/en'), 'umferdin.is');
  assert.equal(safeHostname('not a url'), '');
  assert.equal(requestErrorText({ response: { data: { detail: 'Nope' } } }, 'x'), 'Nope');
  assert.equal(requestErrorText({ response: { data: { detail: [{ msg: 'Value error, Enter a note, a link, or both.' }] } } }, 'x'),
    'Enter a note, a link, or both.');
  assert.equal(requestErrorText(null, 'fallback'), 'fallback');
});
