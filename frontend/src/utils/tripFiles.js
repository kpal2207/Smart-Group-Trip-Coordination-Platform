export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const JOURNAL_PHOTO_PATTERN = /\.(jpe?g|png|webp)$/i;

export function validateTripFile(file) {
  if (!file?.size || file.size > MAX_FILE_BYTES) {
    return 'Choose a file between 1 byte and 5 MiB.';
  }
  return '';
}

export function canDeleteTripFile(file, userId, { canWrite, isHost }) {
  return Boolean(canWrite && (isHost || Number(file?.uploaded_by) === Number(userId)));
}

export function formatFileSizeKiB(sizeBytes) {
  return `${Math.max(1, Math.round(Number(sizeBytes || 0) / 1024))} KiB`;
}

export function isJournalPhotoFilename(filename) {
  return JOURNAL_PHOTO_PATTERN.test(String(filename || ''));
}

export function indexJournalPhotos(files) {
  return new Map(
    (files ?? [])
      .filter(({ filename }) => isJournalPhotoFilename(filename))
      .map((file) => [file.id, file]),
  );
}

export function buildJournalPayload({ title, notes, entryDate, photoIds }) {
  return {
    title,
    notes,
    entry_date: entryDate,
    photo_ids: (photoIds ?? []).map(Number),
  };
}
