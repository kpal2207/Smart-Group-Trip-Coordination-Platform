import React, { useState, useContext } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  MapPin,
  DollarSign,
  ArrowLeft,
  Copy,
  Check,
  Share2,
  LayoutDashboard,
  Users,
  Navigation,
} from 'lucide-react';
import { getTripDetails, getTripRsvpSummary } from '../api/trip';
import { getConvoyLocations } from '../api/telemetry';
import { AuthContext } from '../context/AuthContext';
import ConvoyTracker from '../components/ConvoyTracker';
import TripGlanceCard from '../components/TripGlanceCard';
import TripRsvpPanel from '../components/TripRsvpPanel';

const TRIP_TABS = [
  { id: 'overview', label: 'Overview', Icon: LayoutDashboard },
  { id: 'rsvp', label: 'RSVP & Members', Icon: Users },
  { id: 'convoy', label: 'Live Convoy', Icon: Navigation },
  { id: 'expenses', label: 'Expenses', Icon: DollarSign },
];

const TripDetails = () => {
  const { tripId } = useParams();
  const { user } = useContext(AuthContext);
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState('overview');
  const [copyCodeSuccess, setCopyCodeSuccess] = useState(false);
  const [copyLinkSuccess, setCopyLinkSuccess] = useState(false);
  const [liveConvoyMembers, setLiveConvoyMembers] = useState(null);

  const { data: trip, isLoading, error } = useQuery({
    queryKey: ['trip', tripId],
    queryFn: () => getTripDetails(tripId).then((res) => res.data),
    enabled: !!tripId,
  });

  const {
    data: rsvpSummary,
    isLoading: isRsvpLoading,
  } = useQuery({
    queryKey: ['tripRsvpSummary', tripId],
    queryFn: () => getTripRsvpSummary(tripId).then((res) => res.data),
    enabled: !!tripId && !!trip,
  });

  const { data: fetchedConvoyMembers = [] } = useQuery({
    queryKey: ['convoyLocations', tripId],
    queryFn: () => getConvoyLocations(tripId).then((res) => res.data || []),
    enabled: !!tripId && !!trip,
    refetchInterval: activeTab === 'overview' ? 15000 : false,
  });

  const convoyMembers = liveConvoyMembers || fetchedConvoyMembers;

  const handleRsvpUpdated = async () => {
    await queryClient.invalidateQueries({ queryKey: ['tripRsvpSummary', tripId] });
    await queryClient.invalidateQueries({ queryKey: ['trip', tripId] });
  };

  const errorMsg = error?.response?.status === 404
    ? 'Trip not found or you are not a member.'
    : error?.response?.data?.detail || error?.message;

  const handleCopyCode = async () => {
    if (!trip?.trip_code) return;
    try {
      await navigator.clipboard.writeText(trip.trip_code);
      setCopyCodeSuccess(true);
      setTimeout(() => setCopyCodeSuccess(false), 2500);
    } catch {
      setCopyCodeSuccess(false);
    }
  };

  const shareableUrl = trip ? `${window.location.origin}/trips/join/${trip.trip_code}` : '';

  const handleCopyLink = async () => {
    if (!shareableUrl) return;
    try {
      await navigator.clipboard.writeText(shareableUrl);
      setCopyLinkSuccess(true);
      setTimeout(() => setCopyLinkSuccess(false), 2500);
    } catch {
      setCopyLinkSuccess(false);
    }
  };

  if (isLoading) {
    return (
      <div className="trip-page-container">
        <div className="loading-container" style={{ height: '300px' }}>
          <div className="spinner"></div>
          <p>Loading trip details...</p>
        </div>
      </div>
    );
  }

  if (errorMsg) {
    return (
      <div className="trip-page-container">
        <div className="page-header">
          <Link to="/trips" className="btn btn-secondary btn-sm">
            &larr; Back to My Trips
          </Link>
        </div>
        <div className="alert alert-error">
          <p>{errorMsg}</p>
        </div>
      </div>
    );
  }

  if (!trip) return null;

  const isHost = user && trip && trip.host_id === user.id;
  const isTripEnded = trip?.status === 'ended' || (trip?.end_date && new Date(trip.end_date + 'T23:59:59') < new Date());

  return (
    <div className="trip-page-container">
      <div className="page-header">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <h1>{trip.title}</h1>
            <span className={`badge ${isHost ? 'badge-host' : 'badge-member'}`}>
              {isHost ? 'Host' : 'Member'}
            </span>
            {isTripEnded && (
              <span className="badge" style={{ backgroundColor: '#ef4444', color: '#fff' }}>
                Ended
              </span>
            )}
          </div>
          <p style={{ color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '4px' }}>
            <MapPin size={16} /> {trip.destination}
          </p>
        </div>
        <div className="page-header-actions">
          <Link to={`/trips/${trip.id}/expenses`} className="btn btn-primary btn-sm">
            <DollarSign size={14} style={{ marginRight: '4px' }} />
            Expenses &amp; Splits
          </Link>
          <Link to="/trips" className="btn btn-secondary btn-sm">
            <ArrowLeft size={14} style={{ marginRight: '4px' }} />
            Back to My Trips
          </Link>
        </div>
      </div>

      {/* Sprint 3 Trip Navigation Tabs */}
      <nav className="trip-tabs-bar" role="tablist" aria-label="Trip sections">
        {TRIP_TABS.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={activeTab === id}
            className={`trip-tab-btn ${activeTab === id ? 'active' : ''}`}
            onClick={() => setActiveTab(id)}
          >
            <Icon size={15} />
            <span>{label}</span>
            {id === 'rsvp' && rsvpSummary?.counts?.pending > 0 && (
              <span className="trip-tab-badge">{rsvpSummary.counts.pending}</span>
            )}
          </button>
        ))}
      </nav>

      {/* Tab 1: Overview (Glance Card + Trip Info & Invite) */}
      {activeTab === 'overview' && (
        <div className="trip-tab-panel" role="tabpanel">
          <TripGlanceCard
            trip={trip}
            rsvpSummary={rsvpSummary}
            convoyMembers={convoyMembers}
            onOpenTab={setActiveTab}
          />

          <div className="trip-detail-card">
            <div className="trip-meta-section">
              <div className="trip-meta-item">
                <label>Destination</label>
                <p>{trip.destination}</p>
              </div>
              <div className="trip-meta-item">
                <label>Start Date</label>
                <p>{trip.start_date}</p>
              </div>
              <div className="trip-meta-item">
                <label>End Date</label>
                <p>{trip.end_date}</p>
              </div>
              <div className="trip-meta-item">
                <label>Your Role</label>
                <p>{isHost ? 'Trip Host (Creator)' : 'Trip Member'}</p>
              </div>
            </div>

            <div className="trip-description">
              <label>Description</label>
              <p style={{ color: trip.description ? 'var(--text-color)' : 'var(--text-muted)', whiteSpace: 'pre-wrap' }}>
                {trip.description || 'No description provided for this trip.'}
              </p>
            </div>

            <div className="trip-share-box">
              <h3>Invite Friends to This Trip</h3>
              <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', marginBottom: '15px' }}>
                Share the unique 8-character code or the invite link with travelers so they can join your group trip.
              </p>

              <div className="code-display-row">
                <div>
                  <span className="trip-code-large">{trip.trip_code}</span>
                </div>
                <button
                  type="button"
                  onClick={handleCopyCode}
                  className="btn btn-secondary btn-sm"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                >
                  {copyCodeSuccess ? <><Check size={14} /> Code Copied!</> : <><Copy size={14} /> Copy Code</>}
                </button>
                {copyCodeSuccess && <span className="copy-feedback">Copied to clipboard!</span>}
              </div>

              <div style={{ marginTop: '15px' }}>
                <label style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-muted)' }}>
                  Shareable Link
                </label>
                <div className="share-link-row" style={{ marginTop: '5px' }}>
                  <input
                    type="text"
                    readOnly
                    value={shareableUrl}
                    className="share-link-input"
                  />
                  <button
                    type="button"
                    onClick={handleCopyLink}
                    className="btn btn-primary btn-sm"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                  >
                    {copyLinkSuccess ? <><Check size={14} /> Link Copied!</> : <><Share2 size={14} /> Copy Link</>}
                  </button>
                </div>
                {copyLinkSuccess && <div className="copy-feedback">Link copied! Share it with your group.</div>}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: RSVP & Members */}
      {activeTab === 'rsvp' && (
        <div className="trip-tab-panel" role="tabpanel">
          <TripRsvpPanel
            tripId={trip.id}
            isHost={isHost}
            rsvpSummary={rsvpSummary}
            isLoading={isRsvpLoading}
            onRsvpUpdated={handleRsvpUpdated}
          />
        </div>
      )}

      {/* Tab 3: Live Convoy */}
      {activeTab === 'convoy' && (
        <div className="trip-tab-panel" role="tabpanel">
          <ConvoyTracker
            tripId={trip.id}
            tripTitle={trip.title}
            onTelemetryUpdate={setLiveConvoyMembers}
            isEnded={isTripEnded}
            tripStatus={trip.status || (isTripEnded ? 'ended' : 'active')}
          />
        </div>
      )}

      {/* Tab 4: Expenses */}
      {activeTab === 'expenses' && (
        <div className="trip-tab-panel" role="tabpanel">
          <div className="trip-detail-card" style={{ textAlign: 'center', padding: '36px 24px' }}>
            <DollarSign size={32} style={{ color: 'var(--primary-color)', marginBottom: '10px' }} />
            <h3 style={{ marginBottom: '8px' }}>Trip Expenses &amp; Settlements</h3>
            <p style={{ color: 'var(--text-muted)', marginBottom: '20px' }}>
              Log shared expenses, review splits, dispute entries, or settle balances with your group.
            </p>
            <Link to={`/trips/${trip.id}/expenses`} className="btn btn-primary">
              Open Expense Dashboard &rarr;
            </Link>
          </div>
        </div>
      )}
    </div>
  );
};

export default TripDetails;
