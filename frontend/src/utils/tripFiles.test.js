import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MAX_FILE_BYTES,
  buildJournalPayload,
  canDeleteTripFile,
  formatFileSizeKiB,
  indexJournalPhotos,
  isJournalPhotoFilename,
  validateTripFile,
} from './tripFiles.js';

test('validateTripFile rejects empty and oversized files and accepts valid sizes', () => {
  assert.equal(validateTripFile(null), 'Choose a file between 1 byte and 5 MiB.');
  assert.equal(validateTripFile({ size: 0 }), 'Choose a file between 1 byte and 5 MiB.');
  assert.equal(validateTripFile({ size: MAX_FILE_BYTES + 1 }), 'Choose a file between 1 byte and 5 MiB.');
  assert.equal(validateTripFile({ size: MAX_FILE_BYTES }), '');
  assert.equal(validateTripFile({ size: 1 }), '');
});

test('canDeleteTripFile enforces writable trip and uploader or host authorization', () => {
  const file = { id: 1, uploaded_by: 42 };
  assert.equal(canDeleteTripFile(file, 42, { canWrite: true, isHost: false }), true);
  assert.equal(canDeleteTripFile(file, '42', { canWrite: true, isHost: false }), true);
  assert.equal(canDeleteTripFile(file, 99, { canWrite: true, isHost: false }), false);
  assert.equal(canDeleteTripFile(file, 99, { canWrite: true, isHost: true }), true);
  assert.equal(canDeleteTripFile(file, 42, { canWrite: false, isHost: true }), false);
});

test('formatFileSizeKiB rounds to at least 1 KiB', () => {
  assert.equal(formatFileSizeKiB(10), '1 KiB');
  assert.equal(formatFileSizeKiB(2048), '2 KiB');
});

test('indexJournalPhotos filters only supported photo extensions and maps by id', () => {
  const photos = indexJournalPhotos([
    { id: 1, filename: 'itinerary.pdf' },
    { id: 2, filename: 'notes.txt' },
    { id: 3, filename: 'sunset.JPG' },
    { id: 4, filename: 'camp.webp' },
    { id: 5, filename: 'group.png' },
  ]);
  assert.deepEqual([...photos.keys()], [3, 4, 5]);
  assert.equal(isJournalPhotoFilename('photo.jpeg'), true);
  assert.equal(isJournalPhotoFilename('ticket.pdf'), false);
});

test('buildJournalPayload converts selected photo ids to numbers', () => {
  assert.deepEqual(
    buildJournalPayload({
      title: 'Day 1',
      notes: 'Arrived at basecamp.',
      entryDate: '2026-07-01',
      photoIds: ['3', '5'],
    }),
    {
      title: 'Day 1',
      notes: 'Arrived at basecamp.',
      entry_date: '2026-07-01',
      photo_ids: [3, 5],
    },
  );
});
