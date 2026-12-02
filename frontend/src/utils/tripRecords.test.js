import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildBookingPayload,
  buildTransportPayload,
  extractApiErrorDetail,
  formatLocalDateTimeInput,
  formatLocalTimeShort,
  formatUtcDate,
} from './tripRecords.js';

test('buildBookingPayload normalizes optional fields without stop_id', () => {
  const payload = buildBookingPayload({
    title: '  Harbor Hotel  ',
    category: 'lodging',
    status: 'confirmed',
    start_date: '2026-12-10',
    end_date: '',
    local_time: '',
    confirmation: '   ',
  });

  assert.deepEqual(payload, {
    title: 'Harbor Hotel',
    category: 'lodging',
    status: 'confirmed',
    start_date: '2026-12-10',
    end_date: null,
    local_time: null,
    confirmation: null,
  });
  assert.equal('stop_id' in payload, false);
});

test('buildTransportPayload trims text fields and preserves IANA zones', () => {
  const payload = buildTransportPayload({
    title: '  Morning Ferry  ',
    category: 'ferry',
    departure: '2026-12-10T09:30',
    departure_zone: ' Asia/Kolkata ',
    departure_place: '  ',
    arrival: '2026-12-10T11:45',
    arrival_zone: ' Asia/Kolkata ',
    arrival_place: ' Panaji Jetty ',
  });

  assert.deepEqual(payload, {
    title: 'Morning Ferry',
    category: 'ferry',
    departure: '2026-12-10T09:30',
    departure_zone: 'Asia/Kolkata',
    departure_place: null,
    arrival: '2026-12-10T11:45',
    arrival_zone: 'Asia/Kolkata',
    arrival_place: 'Panaji Jetty',
  });
});

test('time and date formatters strip seconds safely', () => {
  assert.equal(formatLocalTimeShort('14:30:00'), '14:30');
  assert.equal(formatLocalTimeShort(null), '');
  assert.equal(formatLocalDateTimeInput('2026-12-10T08:15:00'), '2026-12-10T08:15');
  assert.equal(formatLocalDateTimeInput(''), '');
  assert.ok(formatUtcDate('2026-12-10').includes('2026'));
});

test('extractApiErrorDetail handles FastAPI string and validation arrays', () => {
  assert.equal(
    extractApiErrorDetail({ response: { data: { detail: 'Booking dates must be within the trip dates.' } } }, 'Fallback'),
    'Booking dates must be within the trip dates.',
  );
  assert.equal(
    extractApiErrorDetail({ response: { data: { detail: [{ msg: 'Arrival must be after departure.' }] } } }, 'Fallback'),
    'Arrival must be after departure.',
  );
  assert.equal(extractApiErrorDetail({}, 'Fallback'), 'Fallback');
});
