import React, { useEffect, useMemo, useState } from 'react';
import { Calendar, Clock, Navigation, Users, AlertTriangle } from 'lucide-react';
import { buildTripGlanceSummary } from '../utils/tripOverview';

const TripGlanceCard = ({ trip, rsvpSummary, convoyMembers = [], onOpenTab }) => {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(timer);
  }, []);

  const summary = useMemo(
    () => buildTripGlanceSummary({ trip, rsvpSummary, convoyMembers, now }),
    [trip, rsvpSummary, convoyMembers, now]
  );

  return (
    <section className="trip-glance-card" data-testid="trip-glance-card" aria-label="Trip at a glance">
      <div className="glance-header">
        <div>
          <span className="glance-eyebrow">TRIP AT A GLANCE</span>
          <h2 className="glance-title">{trip.title}</h2>
        </div>
        <span
          className={`glance-deadline-pill ${
            summary.deadlineInfo.isPassed
              ? 'is-closed'
              : summary.deadlineInfo.hasDeadline
              ? 'is-open'
              : 'is-unset'
          }`}
        >
          <Clock size={13} />
          {summary.deadlineInfo.label}
        </span>
      </div>

      <div className="glance-kpi-grid">
        <div className="glance-kpi-box">
          <div className="glance-kpi-label">
            <Calendar size={14} /> Schedule
          </div>
          <div className="glance-kpi-value">
            {trip.start_date} &rarr; {trip.end_date}
          </div>
          <div className="glance-kpi-sub">{trip.destination}</div>
        </div>

        <div className="glance-kpi-box">
          <div className="glance-kpi-label">
            <Users size={14} /> RSVP Status ({summary.rsvpCounts.total_members} members)
          </div>
          <div className="glance-rsvp-pills">
            <span className="rsvp-pill rsvp-going">Going: {summary.rsvpCounts.going}</span>
            <span className="rsvp-pill rsvp-maybe">Maybe: {summary.rsvpCounts.maybe}</span>
            <span className="rsvp-pill rsvp-declined">Declined: {summary.rsvpCounts.declined}</span>
            <span className="rsvp-pill rsvp-pending">Pending: {summary.rsvpCounts.pending}</span>
          </div>
          {onOpenTab && (
            <button type="button" className="glance-link-btn" onClick={() => onOpenTab('rsvp')}>
              Manage RSVP &rarr;
            </button>
          )}
        </div>

        <div className="glance-kpi-box">
          <div className="glance-kpi-label">
            <Navigation size={14} /> Convoy Telemetry
          </div>
          <div className="glance-kpi-value">
            {summary.activeCount} active / {summary.totalTracked} tracked
          </div>
          <div className="glance-kpi-sub">
            {summary.convoyCounts.stale > 0 && (
              <span className="glance-warn-inline">
                <AlertTriangle size={12} /> {summary.convoyCounts.stale} stale
              </span>
            )}
            {summary.convoyCounts.unavailable > 0 && (
              <span>{summary.convoyCounts.stale > 0 ? ' · ' : ''}{summary.convoyCounts.unavailable} unavailable</span>
            )}
            {summary.convoyCounts.hidden > 0 && (
              <span>
                {summary.convoyCounts.stale > 0 || summary.convoyCounts.unavailable > 0 ? ' · ' : ''}
                {summary.convoyCounts.hidden} ghost
              </span>
            )}
            {summary.convoyCounts.stale === 0 &&
              summary.convoyCounts.unavailable === 0 &&
              summary.convoyCounts.hidden === 0 &&
              (summary.leaderName ? `Lead: ${summary.leaderName}` : 'No active convoy pings yet')}
          </div>
          {onOpenTab && (
            <button type="button" className="glance-link-btn" onClick={() => onOpenTab('convoy')}>
              Open Live Convoy &rarr;
            </button>
          )}
        </div>
      </div>

      {summary.memberSnapshots.length > 0 && (
        <div className="glance-convoy-list">
          <div className="glance-convoy-list-title">Member Position &amp; Freshness Snapshot</div>
          <div className="glance-convoy-rows">
            {summary.memberSnapshots.map((snap) => (
              <div key={snap.user_id} className="glance-convoy-row">
                <div className="glance-member-ident">
                  <strong>{snap.name}</strong>
                  {snap.isLeader && <span className="glance-lead-tag">LEAD</span>}
                  <span className={`glance-status-tag tone-${snap.statusInfo.tone}`}>
                    {snap.statusInfo.label}
                  </span>
                </div>
                <div className="glance-member-meta">
                  <span className="glance-status-detail">{snap.statusInfo.detail}</span>
                  <span className="glance-distance-val">{snap.distanceLabel}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
};

export default TripGlanceCard;
