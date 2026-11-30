import React, { useState, useContext, useEffect, useMemo, useRef } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { QRCodeSVG } from 'qrcode.react';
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
  Crown,
  UserMinus,
} from 'lucide-react';
import { getTripDetails, getTripRsvpSummary, getTripMembers, getTripRoute, removeTripMember, transferTripHost } from '../api/trip';
import { getConvoyLocations } from '../api/telemetry';
import { AuthContext } from '../context/AuthContext';
import ConvoyTracker from '../components/ConvoyTracker';
import TripGlanceCard from '../components/TripGlanceCard';
import TripRsvpPanel from '../components/TripRsvpPanel';
import {
  buildRouteRenderState,
  buildSimulatedTimeoutRouteResponse,
  resolveRouteOrigin,
  resolveTripDestination,
} from '../utils/tripRouteUtils';

const getRequestError = (error) => error?.response?.data?.detail || error?.message || 'Something went wrong. Please try again.';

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
  const [selectedNewHostId, setSelectedNewHostId] = useState('');
  const [memberActionError, setMemberActionError] = useState('');
  const [memberActionNotice, setMemberActionNotice] = useState('');
  const [simulateRouteTimeout, setSimulateRouteTimeout] = useState(false);
  const [routeClock, setRouteClock] = useState(() => Date.now());

  useEffect(() => {
    setSimulateRouteTimeout(false);
    setLiveConvoyMembers(null);
  }, [tripId]);

  useEffect(() => {
    if (activeTab !== 'convoy') return undefined;
    setRouteClock(Date.now());
    const timer = setInterval(() => setRouteClock(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [activeTab]);

  const { data: trip, isLoading, error } = useQuery({
    queryKey: ['trip', tripId],
    queryFn: () => getTripDetails(tripId).then((res) => res.data),
    enabled: !!tripId,
  });

  const membersQuery = useQuery({ queryKey: ['trip-members', tripId], queryFn: () => getTripMembers(tripId).then((res) => res.data), enabled: !!trip?.id });
  const transferMutation = useMutation({
    mutationFn: (newHostId) => transferTripHost(trip.id, newHostId),
    onSuccess: async (_response, newHostId) => {
      const target = (membersQuery.data || []).find((m) => Number(m.user_id) === Number(newHostId));
      setMemberActionError(''); setMemberActionNotice(`Host ownership transferred${target?.name ? ` to ${target.name}` : ''}.`); setSelectedNewHostId('');
      await Promise.all([queryClient.invalidateQueries({ queryKey: ['trip', tripId] }), queryClient.invalidateQueries({ queryKey: ['trip-members', tripId] }), queryClient.invalidateQueries({ queryKey: ['myTrips'] })]);
    }, onError: (e) => { setMemberActionNotice(''); setMemberActionError(getRequestError(e)); },
  });
  const removeMutation = useMutation({
    mutationFn: (memberId) => removeTripMember(trip.id, memberId),
    onSuccess: async (_response, memberId) => {
      const target = (membersQuery.data || []).find((m) => Number(m.user_id) === Number(memberId));
      setMemberActionError(''); setMemberActionNotice(`${target?.name || 'Member'} was removed from the trip.`);
      await Promise.all([queryClient.invalidateQueries({ queryKey: ['trip-members', tripId] }), queryClient.invalidateQueries({ queryKey: ['trip', tripId] }), queryClient.invalidateQueries({ queryKey: ['myTrips'] })]);
    }, onError: (e) => { setMemberActionNotice(''); setMemberActionError(getRequestError(e)); },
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
    refetchInterval: activeTab === 'overview' || (activeTab === 'convoy' && !liveConvoyMembers) ? 15000 : false,
  });

  const convoyMembers = liveConvoyMembers || fetchedConvoyMembers;

  const routeDestination = useMemo(() => resolveTripDestination(trip), [trip]);

  const originResult = useMemo(
    () =>
      resolveRouteOrigin(convoyMembers, {
        currentUserId: user?.id,
        now: routeClock,
      }),
    [convoyMembers, user?.id, routeClock]
  );

  const originCoord = originResult.origin;
  const isDevSimulateTimeout = Boolean(import.meta.env.DEV && simulateRouteTimeout);

  const originBucketKey = originCoord
    ? `${originCoord.latitude.toFixed(3)},${originCoord.longitude.toFixed(3)}`
    : null;
  const destinationKey = routeDestination
    ? `${routeDestination.latitude.toFixed(5)},${routeDestination.longitude.toFixed(5)}`
    : null;

  const latestOriginRef = useRef(originCoord);
  latestOriginRef.current = originCoord;

  const routeQuery = useQuery({
    queryKey: ['tripRoute', trip?.id, originBucketKey, destinationKey],
    queryFn: ({ signal }) => {
      const activeOrigin = latestOriginRef.current;
      return getTripRoute(
        trip.id,
        { latitude: activeOrigin.latitude, longitude: activeOrigin.longitude },
        { latitude: routeDestination.latitude, longitude: routeDestination.longitude },
        { signal }
      ).then((res) => res.data);
    },
    enabled: Boolean(
      trip?.id &&
        activeTab === 'convoy' &&
        originCoord &&
        routeDestination &&
        !isDevSimulateTimeout
    ),
    staleTime: 30_000,
    retry: false,
  });

  const effectiveRouteResponse = useMemo(() => {
    if (isDevSimulateTimeout) {
      return buildSimulatedTimeoutRouteResponse(originCoord, routeDestination);
    }
    return routeQuery.data ?? null;
  }, [isDevSimulateTimeout, originCoord, routeDestination, routeQuery.data]);

  const routeRenderState = useMemo(
    () =>
      buildRouteRenderState(effectiveRouteResponse, {
        hasDestination: Boolean(routeDestination),
        hasOrigin: Boolean(originCoord),
        originMessage: originResult.message,
        isLoading: !isDevSimulateTimeout && routeQuery.isLoading,
        error: !isDevSimulateTimeout ? routeQuery.error : null,
        isSimulatedTimeout: isDevSimulateTimeout,
      }),
    [
      effectiveRouteResponse,
      routeDestination,
      originCoord,
      originResult.message,
      isDevSimulateTimeout,
      routeQuery.isLoading,
      routeQuery.error,
    ]
  );

  const handleToggleSimulateTimeout = useMemo(
    () =>
      import.meta.env.DEV
        ? () => setSimulateRouteTimeout((prev) => !prev)
        : undefined,
    []
  );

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

  const handleTransferHost = (event) => {
    event.preventDefault();
    if (!selectedNewHostId || transferMutation.isPending) return;
    const target = (membersQuery.data || []).find((m) => Number(m.user_id) === Number(selectedNewHostId));
    if (!window.confirm(`Transfer host ownership to ${target?.name || 'this member'}? You will become a regular member.`)) return;
    setMemberActionError(''); setMemberActionNotice(''); transferMutation.mutate(Number(selectedNewHostId));
  };
  const handleRemoveMember = (member) => {
    if (removeMutation.isPending || !window.confirm(`Remove ${member.name || 'this member'} from the trip? They will lose access to this trip.`)) return;
    setMemberActionError(''); setMemberActionNotice(''); removeMutation.mutate(Number(member.user_id));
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

  const isHost = Boolean(user && Number(trip.host_id) === Number(user.id));
  const members = membersQuery.data || [];
  const transferableMembers = members.filter((m) => Number(m.user_id) !== Number(trip.host_id));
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
                Share the unique 8-character code, invite link, or QR code with travelers so they can join your group trip.
              </p>

              <div className="trip-invite-layout">
                <div className="trip-invite-details">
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
              <div className="trip-qr-panel">
                <QRCodeSVG value={shareableUrl} size={168} level="M" includeMargin title={`Join ${trip.title} on ConvoySync`} />
                <span>Scan to open the invite link</span>
              </div>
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
            destination={routeDestination}
            route={routeRenderState}
            simulateTimeout={isDevSimulateTimeout}
            onToggleSimulateTimeout={handleToggleSimulateTimeout}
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

      {/* PR #47: trip roster and host controls */}
      <section className="trip-members-panel" aria-labelledby="trip-members-heading">
        <div className="trip-members-heading-row"><div><h2 id="trip-members-heading">Trip Members</h2><p>Manage who belongs to this trip and who has host permissions.</p></div><span className="trip-member-count">{membersQuery.isLoading ? '…' : members.length} members</span></div>
        {memberActionError && <div className="trip-management-message error" role="alert">{memberActionError}</div>}
        {memberActionNotice && <div className="trip-management-message success" role="status">{memberActionNotice}</div>}
        {membersQuery.isLoading ? <p className="trip-members-empty">Loading members…</p> : membersQuery.isError ? <p className="trip-management-message error" role="alert">{getRequestError(membersQuery.error)}</p> : (
          <div className="trip-members-list">{members.map((member) => {
            const memberIsHost = Number(member.user_id) === Number(trip.host_id);
            const isCurrentUser = Number(member.user_id) === Number(user?.id);
            return <div className="trip-member-row" key={member.user_id}>
              <div className="trip-member-identity"><span className="trip-member-avatar" aria-hidden="true">{(member.name || 'M').trim().charAt(0).toUpperCase()}</span><div><strong>{member.name || `Member #${member.user_id}`}{isCurrentUser ? ' (You)' : ''}</strong><span>{memberIsHost ? 'Trip host' : 'Trip member'}</span></div></div>
              <div className="trip-member-actions">{memberIsHost ? <span className="trip-role-pill host"><Crown size={13} /> Host</span> : <span className="trip-role-pill">Member</span>}
                {isHost && !memberIsHost && <button type="button" className="btn btn-remove-member btn-sm" onClick={() => handleRemoveMember(member)} disabled={removeMutation.isPending} aria-label={`Remove ${member.name || 'member'} from trip`}><UserMinus size={14} /> Remove</button>}
              </div></div>;
          })}{members.length === 0 && <p className="trip-members-empty">No members found for this trip.</p>}</div>
        )}
        {isHost && !membersQuery.isLoading && !membersQuery.isError && transferableMembers.length > 0 && <form className="trip-transfer-form" onSubmit={handleTransferHost}><div><label htmlFor="new-trip-host">Transfer host ownership</label><p>The selected member becomes the host. Your role changes to Member.</p></div><div className="trip-transfer-controls"><select id="new-trip-host" value={selectedNewHostId} onChange={(event) => setSelectedNewHostId(event.target.value)} required><option value="">Select a member</option>{transferableMembers.map((m) => <option key={m.user_id} value={m.user_id}>{m.name || `Member #${m.user_id}`}</option>)}</select><button type="submit" className="btn btn-primary btn-sm" disabled={!selectedNewHostId || transferMutation.isPending}>{transferMutation.isPending ? 'Transferring…' : 'Transfer Host'}</button></div></form>}
        {!isHost && <p className="trip-member-permission-note">Only the trip host can transfer ownership or remove members.</p>}
      </section>
    </div>
  );
};

export default TripDetails;
