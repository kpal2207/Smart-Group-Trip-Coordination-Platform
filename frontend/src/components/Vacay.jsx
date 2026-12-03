import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';

const categories = { vacation: 'Vacation', half_day: 'Half day', holiday: 'Holiday', flex: 'Flex day' };
const monthName = new Intl.DateTimeFormat(undefined, { month: 'long', timeZone: 'UTC' });
const dayName = new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeZone: 'UTC' });

function calendarForYear(year) {
  return Array.from({ length: 12 }, (_, month) => {
    const first = new Date(Date.UTC(year, month, 1));
    const length = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    return {
      label: monthName.format(first),
      offset: (first.getUTCDay() + 6) % 7,
      dates: Array.from({ length }, (_, day) => new Date(Date.UTC(year, month, day + 1))),
    };
  });
}

export default function Vacay({ records, trips, save, remove, busy }) {
  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState(currentYear);
  const [editing, setEditing] = useState(null);
  const months = useMemo(() => calendarForYear(year), [year]);
  const leaves = records.filter(({ data }) => data.kind === 'leave' &&
    data.start_date <= `${year}-12-31` && data.end_date >= `${year}-01-01`);
  const allowance = records.find(({ data }) => data.kind === 'allowance' && data.year === year);
  const days = allowance?.data.days;
  const calendar = months.map(({ dates, ...month }) => ({
    ...month, days: dates.map((date) => {
      const iso = date.toISOString().slice(0, 10);
      return {
        date, iso, weekend: [0, 6].includes(date.getUTCDay()),
        leave: leaves.filter(({ data }) => data.start_date <= iso && iso <= data.end_date),
        trips: trips.filter((trip) => trip.start_date <= iso && iso <= trip.end_date),
      };
    }),
  }));
  const used = calendar.flatMap((month) => month.days).reduce((total, day) => {
    const types = day.leave.map(({ data }) => data.category);
    if (day.weekend || types.includes('holiday')) return total;
    return total + (types.includes('vacation') ? 1 : types.includes('half_day') ? 0.5 : 0);
  }, 0);
  const record = leaves.find(({ id }) => id === editing);
  const edit = record?.data;
  const changeYear = (delta) => { setYear(year + delta); setEditing(null); };
  return <div className="vacay-layout">
    <aside className="travel-panel vacay-controls" aria-label="Calendar settings">
      <div className="vacay-year">
        <button type="button" className="btn btn-secondary btn-sm" aria-label="Previous year" disabled={year <= 1900}
          onClick={() => changeYear(-1)}><ChevronLeft size={17} aria-hidden="true" /></button>
        <h2>{year}</h2>
        <button type="button" className="btn btn-secondary btn-sm" aria-label="Next year" disabled={year >= 2200}
          onClick={() => changeYear(1)}><ChevronRight size={17} aria-hidden="true" /></button>
      </div>
      <form className="travel-form" key={`${year}:${days}`} onSubmit={(event) => {
        event.preventDefault();
        save(allowance?.id, { kind: 'allowance', year, days: Number(new FormData(event.currentTarget).get('days')) });
      }}>
        <label>Annual allowance<input name="days" type="number" min="0" max="366" step="0.5" defaultValue={days} required /></label>
        <button className="btn btn-secondary" disabled={busy}>Save allowance</button>
      </form>
      <dl className="vacay-balance">
        <div><dt>Used</dt><dd>{used}</dd></div>
        <div><dt>Remaining</dt><dd>{days === undefined ? '—' : days - used}</dd></div>
      </dl>
      <button className="btn btn-primary" onClick={() => setEditing('new')}>Add time off</button>
      {editing !== null && <form className="travel-form" key={editing} onSubmit={async (event) => {
        event.preventDefault();
        const data = Object.fromEntries(new FormData(event.currentTarget));
        if (await save(record?.id, { ...data, kind: 'leave' })) setEditing(null);
      }}>
        <label>Label<input name="name" defaultValue={edit?.name} maxLength={120} required /></label>
        <label>Starts<input type="date" name="start_date" defaultValue={edit?.start_date} required /></label>
        <label>Ends<input type="date" name="end_date" defaultValue={edit?.end_date} required /></label>
        <label>Type<select name="category" defaultValue={edit?.category}>
          {Object.entries(categories).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
        </select></label>
        <div className="travel-actions">
          <button className="btn btn-primary" disabled={busy}>Save time off</button>
          <button type="button" className="btn btn-secondary" onClick={() => setEditing(null)}>Cancel</button>
        </div>
      </form>}
      <ul className="travel-list">
        {leaves.map(({ id, data }) => <li key={id}>
          <div><strong>{data.name}</strong><p>{data.start_date} to {data.end_date}</p></div>
          <div className="travel-actions">
            <button className="btn btn-secondary btn-sm" onClick={() => setEditing(id)}>Edit</button>
            <button className="btn btn-secondary btn-sm" disabled={busy}
              onClick={() => { if (window.confirm(`Remove ${data.name}?`)) remove(id); }}>Remove</button>
          </div>
        </li>)}
      </ul>
    </aside>
    <section aria-label={`${year} calendar`}>
      <ul className="vacay-legend">
        {Object.entries(categories).map(([key, label]) => <li key={key} data-leave={key}>{label}</li>)}
        <li className="vacay-trip-key">Trip dates</li>
      </ul>
      <div className="vacay-calendar">
        {calendar.map((month) => <section key={month.label} className="travel-panel vacay-month" aria-label={month.label}>
          <h3>{month.label}</h3>
          <div className="vacay-month-grid">
            {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day) => <span className="vacay-weekday" key={day}>{day}</span>)}
            {Array.from({ length: month.offset }, (_, blank) => <span key={blank} aria-hidden="true" />)}
            {month.days.map(({ date, iso, leave, trips: dayTrips, weekend }) => {
              const title = [dayName.format(date), ...leave.map(({ data }) => data.name), ...dayTrips.map((trip) => trip.title)].join(' · ');
              const attrs = { title, 'aria-label': title, 'data-leave': leave[0]?.data.category, 'data-weekend': weekend, 'data-trip': Boolean(dayTrips.length) };
              return dayTrips.length === 1
                ? <Link key={iso} to={`/trips/${dayTrips[0].id}`} {...attrs}>{date.getUTCDate()}</Link>
                : <span key={iso} {...attrs}>{date.getUTCDate()}</span>;
            })}
          </div>
        </section>)}
      </div>
    </section>
  </div>;
}
