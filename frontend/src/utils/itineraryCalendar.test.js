import assert from 'node:assert/strict';
import { test } from 'node:test';
import { itineraryCalendar } from './itineraryCalendar.js';

test('calendar exports all-day and local time stops, escaping and folding UTF-8 text', () => {
  const data = itineraryCalendar(1, [
    { id: 2, title: 'Lunch, then fuel', stop_date: '2026-12-02', local_time: '09:15:00', notes: `First\n${'é'.repeat(120)}` },
    { id: 3, title: 'Walk', stop_date: '2026-12-03' },
  ], new Date('2026-12-01T00:00:00Z'));
  assert.match(data, /DTSTART:20261202T091500\r\n/);
  assert.match(data, /DTSTART;VALUE=DATE:20261203\r\n/);
  assert.ok(data.includes('SUMMARY:Lunch\\, then fuel'));
  assert.ok(data.replace(/\r\n /g, '').includes(`DESCRIPTION:First\\n${'é'.repeat(120)}`));
  assert.ok(data.split('\r\n').every((line) => Buffer.byteLength(line) <= 75));
});
