const encoder = new TextEncoder();

function escapeText(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/[;,]/g, '\\$&');
}

function fold(line) {
  let output = '';
  let size = 0;
  for (const char of line) {
    const width = encoder.encode(char).length;
    if (size + width > 75) {
      output += '\r\n ';
      size = 1;
    }
    output += char;
    size += width;
  }
  return output;
}

export function itineraryCalendar(tripId, stops, now = new Date()) {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//ConvoySync//Itinerary//EN', 'CALSCALE:GREGORIAN'];
  for (const stop of stops) {
    const date = stop.stop_date.replace(/-/g, '');
    lines.push('BEGIN:VEVENT', `UID:trip-${tripId}-stop-${stop.id}@convoysync`, `DTSTAMP:${stamp}`,
      stop.local_time ? `DTSTART:${date}T${stop.local_time.slice(0, 5).replace(':', '')}00` : `DTSTART;VALUE=DATE:${date}`,
      `SUMMARY:${escapeText(stop.title)}`);
    if (stop.location) lines.push(`LOCATION:${escapeText(stop.location)}`);
    if (stop.notes) lines.push(`DESCRIPTION:${escapeText(stop.notes)}`);
    lines.push('END:VEVENT');
  }
  return [...lines, 'END:VCALENDAR', ''].map(fold).join('\r\n');
}
