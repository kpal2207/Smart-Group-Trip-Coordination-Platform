export const BOOKING_CATEGORIES = {
  lodging: 'Lodging',
  parking: 'Parking',
  activity: 'Activity',
};

export const BOOKING_STATUSES = {
  planned: 'Planned',
  confirmed: 'Confirmed',
  cancelled: 'Cancelled',
};

export const TRANSPORT_CATEGORIES = {
  flight: 'Flight',
  train: 'Train',
  ferry: 'Ferry',
  other: 'Other transport',
};

const utcDateFormatter = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });

export function formatUtcDate(isoDate) {
  if (!isoDate) return '';
  return utcDateFormatter.format(new Date(`${isoDate.slice(0, 10)}T00:00:00Z`));
}

export function formatLocalTimeShort(localTime) {
  return localTime ? localTime.slice(0, 5) : '';
}

export function formatLocalDateTimeInput(localDateTime) {
  return localDateTime ? localDateTime.slice(0, 16) : '';
}

export function buildBookingPayload(values) {
  return {
    title: (values.title ?? '').trim(),
    category: values.category || 'lodging',
    status: values.status || 'planned',
    start_date: values.start_date,
    end_date: values.end_date || null,
    local_time: values.local_time || null,
    confirmation: (values.confirmation ?? '').trim() || null,
  };
}

export function buildTransportPayload(values) {
  return {
    title: (values.title ?? '').trim(),
    category: values.category || 'flight',
    departure: values.departure,
    departure_zone: (values.departure_zone ?? '').trim(),
    departure_place: (values.departure_place ?? '').trim() || null,
    arrival: values.arrival,
    arrival_zone: (values.arrival_zone ?? '').trim(),
    arrival_place: (values.arrival_place ?? '').trim() || null,
  };
}

export function extractApiErrorDetail(error, fallback) {
  const detail = error?.response?.data?.detail;
  if (typeof detail === 'string' && detail.trim()) {
    return detail;
  }
  if (Array.isArray(detail) && typeof detail[0]?.msg === 'string' && detail[0].msg.trim()) {
    return detail[0].msg;
  }
  return fallback;
}
