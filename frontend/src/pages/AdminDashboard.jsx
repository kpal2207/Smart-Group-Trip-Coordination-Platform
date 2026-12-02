import React, { useContext, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { getAdminOverview, getAdminTrips } from '../api/admin';
import { AuthContext } from '../context/AuthContext';
import '../styles/admin.css';

const PAGE_SIZE = 20;
const countFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const isAccessDenied = (error) => [401, 403].includes(error?.response?.status);
const shouldRetryReport = (count, error) => count < 1 && !isAccessDenied(error);
const formatCount = (value) => countFormat.format(value);

function formatCurrency(value, currency) {
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency', currency, currencyDisplay: 'code',
    }).format(value);
  } catch {
    return `${formatCount(value)} ${currency}`;
  }
}

function StatusChart({ title, rows }) {
  const total = rows.reduce((sum, { count }) => sum + count, 0);
  return (
    <section className="admin-card">
      <h2>{title}</h2>
      <ul className="admin-chart">
        {rows.map(({ label, count, tone }) => (
          <li key={label}>
            <div className="admin-chart-label"><span>{label}</span><strong>{formatCount(count)}</strong></div>
            <div className="admin-chart-track" aria-hidden="true">
              <div className={`admin-chart-bar admin-chart-bar--${tone}`} style={{ width: `${total ? count / total * 100 : 0}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Overview({ report }) {
  const groups = report.group_sizes;
  const sos = report.sos_counts;
  const expenses = report.expense_volume;
  const metrics = [
    ['Total trips', report.total_trips_count],
    ['Registered users', report.total_users_count],
    ['Trip memberships', groups.total_memberships],
    ['Expenses recorded', expenses.total_expenses_count],
  ];

  return (
    <>
      <dl className="admin-summary">
        {metrics.map(([label, value]) => (
          <div className="admin-card" key={label}>
            <dt>{label}</dt>
            <dd>{formatCount(value)}</dd>
          </div>
        ))}
      </dl>
      <div className="admin-reports">
        <StatusChart title="Trip status" rows={[
          { label: 'Active', count: report.active_trips_count, tone: 'primary' },
          { label: 'Ended', count: report.ended_trips_count, tone: 'muted' },
        ]} />
        <StatusChart title="SOS alerts" rows={[
          { label: 'Active', count: sos.active, tone: 'alert' },
          { label: 'Resolved', count: sos.resolved, tone: 'primary' },
          { label: 'Cancelled', count: sos.cancelled, tone: 'muted' },
        ]} />
        <section className="admin-card">
          <h2>Group sizes</h2>
          {groups.total_trips > 0 ? (
            <dl className="admin-breakdown">
              <div><dt>Average members</dt><dd>{formatCount(groups.average_group_size)}</dd></div>
              <div><dt>Smallest group</dt><dd>{formatCount(groups.min_group_size)}</dd></div>
              <div><dt>Largest group</dt><dd>{formatCount(groups.max_group_size)}</dd></div>
            </dl>
          ) : <p>No trips to report.</p>}
        </section>
        <section className="admin-card">
          <h2>Expense volume by currency</h2>
          {expenses.by_currency.length ? (
            <dl className="admin-breakdown">
              {expenses.by_currency.map(({ currency, total_amount, expense_count }) => (
                <div key={currency}>
                  <dt>{currency} · {formatCount(expense_count)} {expense_count === 1 ? 'expense' : 'expenses'}</dt>
                  <dd>{formatCurrency(total_amount, currency)}</dd>
                </div>
              ))}
            </dl>
          ) : <p>No recorded expenses.</p>}
        </section>
      </div>
    </>
  );
}

export default function AdminDashboard() {
  const { user } = useContext(AuthContext);
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(0);

  const overview = useQuery({
    queryKey: ['admin', user.id, 'overview'],
    queryFn: ({ signal }) => getAdminOverview(signal),
    retry: shouldRetryReport,
    refetchOnMount: 'always',
  });
  const trips = useQuery({
    queryKey: ['admin', user.id, 'trips', status, page],
    queryFn: ({ signal }) => getAdminTrips({ status, limit: PAGE_SIZE, offset: page * PAGE_SIZE, signal }),
    retry: shouldRetryReport,
    refetchOnMount: 'always',
  });

  const busy = overview.isFetching || trips.isFetching;
  const refresh = () => { void Promise.all([overview.refetch(), trips.refetch()]); };
  const report = overview.data;
  const total = report && (status === 'active' ? report.active_trips_count
    : status === 'ended' ? report.ended_trips_count : report.total_trips_count);

  return (
    <main className="admin-dashboard">
      <header className="admin-heading">
        <h1>Admin dashboard</h1>
        <button type="button" className="btn btn-secondary btn-sm" onClick={refresh} disabled={busy}>
          {busy ? 'Refreshing…' : 'Refresh reports'}
        </button>
      </header>
      {isAccessDenied(overview.error) || isAccessDenied(trips.error) ? (
        <p role="alert">Admin access is required to view these reports. <Link to="/trips">Back to My Trips</Link></p>
      ) : (
        <>
          {overview.isError ? <p role="alert">Could not load the overview. Refresh reports to try again.</p>
            : overview.isPending ? <p role="status">{overview.isPaused ? 'Connect to the internet to load reports.' : 'Loading overview…'}</p>
              : <Overview report={report} />}
          <section className="admin-card admin-trip-report">
            <div className="admin-heading">
              <h2>Trip reports</h2>
              <label className="admin-filter">
                Status
                <select value={status} onChange={(event) => { setStatus(event.target.value); setPage(0); }}>
                  <option value="">All trips</option>
                  <option value="active">Active</option>
                  <option value="ended">Ended</option>
                </select>
              </label>
            </div>
            {trips.isError ? (
              <p role="alert">Could not load trip reports. Refresh reports to try again.</p>
            ) : trips.isPending ? (
              <p role="status">{trips.isPaused ? 'Connect to the internet to load trip reports.' : 'Loading trip reports…'}</p>
            ) : trips.data.length ? (
              <div className="admin-table-wrap" tabIndex={0} role="region" aria-label="Trip reports table">
                <table className="admin-table">
                  <thead><tr>{['Trip', 'Status', 'Members', 'RSVP going', 'Active SOS', 'Expenses'].map((name) => <th key={name} scope="col">{name}</th>)}</tr></thead>
                  <tbody>
                    {trips.data.map((trip) => (
                      <tr key={trip.trip_id}>
                        <th scope="row">{trip.title}<small>{trip.destination}</small></th>
                        <td>{trip.trip_status === 'active' ? 'Active' : 'Ended'}</td>
                        <td>{formatCount(trip.member_count)}</td>
                        <td>{formatCount(trip.going_count)}</td>
                        <td>{formatCount(trip.sos_active_count)}</td>
                        <td>{formatCount(trip.expense_count)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p>No trips match this filter.</p>}
            {(page > 0 || (total ?? 0) > PAGE_SIZE || (total == null && trips.data?.length === PAGE_SIZE)) && (
              <nav className="admin-pagination" aria-label="Trip report pages">
                <button type="button" className="btn btn-secondary btn-sm" disabled={page === 0 || trips.isFetching} onClick={() => setPage(page - 1)}>Previous</button>
                <span>Page {page + 1}</span>
                <button type="button" className="btn btn-secondary btn-sm" disabled={trips.isFetching || (total == null ? trips.data?.length !== PAGE_SIZE : (page + 1) * PAGE_SIZE >= total)} onClick={() => setPage(page + 1)}>Next</button>
              </nav>
            )}
          </section>
        </>
      )}
    </main>
  );
}
