import React, { useEffect, useState } from 'react';
import { CheckCircle2, HelpCircle, XCircle, Lock, Clock, Users } from 'lucide-react';
import { submitTripRsvp, updateTripRsvpDeadline } from '../api/trip';
import { formatRsvpDeadline } from '../utils/tripOverview';
import { runTripRsvpWrite, OFFLINE_RSVP_READ_ONLY_MESSAGE } from '../utils/tripRsvpWriteGuard';

const toLocalDatetimeInput = (isoString) => {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const STATUS_BADGE = {
  going: { label: 'Going', className: 'rsvp-going' },
  maybe: { label: 'Maybe', className: 'rsvp-maybe' },
  declined: { label: 'Declined', className: 'rsvp-declined' },
  pending: { label: 'Pending', className: 'rsvp-pending' },
};

const TripRsvpPanel = ({ tripId, isHost, rsvpSummary, isLoading, isOfflineReadOnly = false, onRsvpUpdated }) => {
  const [submittingStatus, setSubmittingStatus] = useState(null);
  const [deadlineInput, setDeadlineInput] = useState('');
  const [savingDeadline, setSavingDeadline] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    setDeadlineInput(toLocalDatetimeInput(rsvpSummary?.rsvp_deadline));
  }, [rsvpSummary?.rsvp_deadline]);

  const handleRsvp = async (nextStatus) => {
    setErrorMsg('');
    setFeedback(null);
    setSubmittingStatus(nextStatus);
    try {
      await runTripRsvpWrite({ isReadOnly: isOfflineReadOnly, action: () => submitTripRsvp(tripId, nextStatus) });
      setFeedback(`Your RSVP has been updated to "${nextStatus.toUpperCase()}".`);
      if (onRsvpUpdated) await onRsvpUpdated();
    } catch (err) {
      const detail = err.response?.data?.detail || err.message || 'Could not update RSVP.';
      setErrorMsg(detail);
    } finally {
      setSubmittingStatus(null);
    }
  };

  const handleDeadlineSave = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setFeedback(null);
    setSavingDeadline(true);
    try {
      const isoDeadline = deadlineInput ? new Date(deadlineInput).toISOString() : null;
      await runTripRsvpWrite({ isReadOnly: isOfflineReadOnly, action: () => updateTripRsvpDeadline(tripId, isoDeadline) });
      setFeedback(isoDeadline ? 'RSVP deadline updated.' : 'RSVP deadline cleared.');
      if (onRsvpUpdated) await onRsvpUpdated();
    } catch (err) {
      setErrorMsg(err.response?.data?.detail || err.message || 'Failed to update RSVP deadline.');
    } finally {
      setSavingDeadline(false);
    }
  };

  const handleClearDeadline = async () => {
    setErrorMsg('');
    setFeedback(null);
    setSavingDeadline(true);
    try {
      await runTripRsvpWrite({ isReadOnly: isOfflineReadOnly, action: () => updateTripRsvpDeadline(tripId, null) });
      setDeadlineInput('');
      setFeedback('RSVP deadline cleared.');
      if (onRsvpUpdated) await onRsvpUpdated();
    } catch (err) {
      setErrorMsg(err.response?.data?.detail || err.message || 'Failed to clear RSVP deadline.');
    } finally {
      setSavingDeadline(false);
    }
  };

  if (isLoading && !rsvpSummary) {
    return (
      <div className="trip-detail-card">
        <p style={{ color: 'var(--text-muted)' }}>Loading RSVP summary...</p>
      </div>
    );
  }

  const counts = rsvpSummary?.counts || { total_members: 0, going: 0, maybe: 0, declined: 0, pending: 0 };
  const myStatus = rsvpSummary?.my_rsvp_status || 'pending';
  const isLocked = Boolean(rsvpSummary?.is_deadline_passed);
  const deadlineInfo = formatRsvpDeadline(rsvpSummary?.rsvp_deadline);
  const members = rsvpSummary?.members || [];

  return (
    <div className="trip-detail-card rsvp-panel" data-testid="trip-rsvp-panel">
      <div className="rsvp-panel-header">
        <div>
          <h3>Trip RSVP &amp; Attendance</h3>
          <p className="rsvp-subtitle">
            Confirm whether you are joining this trip. Responses lock automatically once the deadline passes.
          </p>
        </div>
        <span className={`glance-deadline-pill ${isLocked ? 'is-closed' : deadlineInfo.hasDeadline ? 'is-open' : 'is-unset'}`}>
          <Clock size={13} />
          {deadlineInfo.label}
        </span>
      </div>

      {isLocked && (
        <div className="rsvp-locked-banner" role="alert">
          <Lock size={16} />
          <span>
            <strong>RSVP Deadline Passed:</strong> Responses are now locked.
            {isHost ? ' As host, you can extend or clear the deadline below.' : ' Contact the trip host if you need an extension.'}
          </span>
        </div>
      )}

      {errorMsg && (
        <div className="alert alert-error" style={{ marginBottom: '15px' }}>
          <p>{errorMsg}</p>
        </div>
      )}

      {feedback && (
        <div className="rsvp-success-banner" style={{ marginBottom: '15px' }}>
          {feedback}
        </div>
      )}

      {isOfflineReadOnly && (
        <div className="alert alert-info" role="status">
          {OFFLINE_RSVP_READ_ONLY_MESSAGE}
        </div>
      )}

      {/* Member RSVP Action Buttons */}
      <div className="rsvp-action-box">
        <span className="rsvp-action-label">Your Response:</span>
        <div className="rsvp-buttons-row">
          <button
            type="button"
            disabled={isOfflineReadOnly || isLocked || submittingStatus !== null}
            onClick={() => handleRsvp('going')}
            className={`rsvp-choice-btn ${myStatus === 'going' ? 'active-going' : ''}`}
          >
            <CheckCircle2 size={16} />
            Going
          </button>
          <button
            type="button"
            disabled={isOfflineReadOnly || isLocked || submittingStatus !== null}
            onClick={() => handleRsvp('maybe')}
            className={`rsvp-choice-btn ${myStatus === 'maybe' ? 'active-maybe' : ''}`}
          >
            <HelpCircle size={16} />
            Maybe
          </button>
          <button
            type="button"
            disabled={isOfflineReadOnly || isLocked || submittingStatus !== null}
            onClick={() => handleRsvp('declined')}
            className={`rsvp-choice-btn ${myStatus === 'declined' ? 'active-declined' : ''}`}
          >
            <XCircle size={16} />
            Declined
          </button>
        </div>
      </div>

      {/* Host Summary Counts */}
      <div className="rsvp-summary-grid">
        <div className="rsvp-summary-stat">
          <span className="stat-num">{counts.total_members}</span>
          <span className="stat-lbl">Total Members</span>
        </div>
        <div className="rsvp-summary-stat stat-going">
          <span className="stat-num">{counts.going}</span>
          <span className="stat-lbl">Going</span>
        </div>
        <div className="rsvp-summary-stat stat-maybe">
          <span className="stat-num">{counts.maybe}</span>
          <span className="stat-lbl">Maybe</span>
        </div>
        <div className="rsvp-summary-stat stat-declined">
          <span className="stat-num">{counts.declined}</span>
          <span className="stat-lbl">Declined</span>
        </div>
        <div className="rsvp-summary-stat stat-pending">
          <span className="stat-num">{counts.pending}</span>
          <span className="stat-lbl">Pending</span>
        </div>
      </div>

      {/* Host-only Deadline Management */}
      {isHost && (
        <form onSubmit={handleDeadlineSave} className="rsvp-deadline-form">
          <label htmlFor="host-rsvp-deadline">
            Host Control — Set / Extend RSVP Deadline
          </label>
          <div className="rsvp-deadline-controls">
            <input
              id="host-rsvp-deadline"
              type="datetime-local"
              value={deadlineInput}
              onChange={(e) => setDeadlineInput(e.target.value)}
              disabled={isOfflineReadOnly}
            />
            <button type="submit" className="btn btn-primary btn-sm" disabled={isOfflineReadOnly || savingDeadline}>
              {savingDeadline ? 'Saving...' : 'Save Deadline'}
            </button>
            {rsvpSummary?.rsvp_deadline && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleClearDeadline}
                disabled={isOfflineReadOnly || savingDeadline}
              >
                Clear
              </button>
            )}
          </div>
        </form>
      )}

      {/* Member RSVP Roster */}
      <div className="rsvp-roster">
        <h4>
          <Users size={15} /> Group Responses ({members.length})
        </h4>
        <div className="rsvp-member-list">
          {members.map((m) => {
            const badge = STATUS_BADGE[m.rsvp_status] || STATUS_BADGE.pending;
            return (
              <div key={m.user_id} className="rsvp-member-row">
                <div>
                  <strong>{m.name}</strong>
                  <span className="rsvp-member-role">
                    {m.role === 'host' ? 'Host' : 'Member'}
                  </span>
                </div>
                <span className={`rsvp-pill ${badge.className}`}>{badge.label}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export default TripRsvpPanel;
