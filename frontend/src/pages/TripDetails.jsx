import React, { useContext, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { QRCodeSVG } from 'qrcode.react';
import { MapPin, DollarSign, ArrowLeft, Copy, Check, Share2, Crown, UserMinus } from 'lucide-react';
import {
  getTripDetails,
  getTripMembers,
  removeTripMember,
  transferTripHost,
} from '../api/trip';
import { AuthContext } from '../context/AuthContext';
import ConvoyTracker from '../components/ConvoyTracker';

const getRequestError = (error) =>
  error?.response?.data?.detail || error?.message || 'Something went wrong. Please try again.';

const TripDetails = () => {
  const { tripId } = useParams();
  const { user } = useContext(AuthContext);
  const queryClient = useQueryClient();

  const [copyCodeSuccess, setCopyCodeSuccess] = useState(false);
  const [copyLinkSuccess, setCopyLinkSuccess] = useState(false);
  const [selectedNewHostId, setSelectedNewHostId] = useState('');
  const [memberActionError, setMemberActionError] = useState('');
  const [memberActionNotice, setMemberActionNotice] = useState('');

  const { data: trip, isLoading, error } = useQuery({
    queryKey: ['trip', tripId],
    queryFn: () => getTripDetails(tripId).then((res) => res.data),
    enabled: !!tripId,
  });

  const membersQuery = useQuery({
    queryKey: ['trip-members', tripId],
    queryFn: () => getTripMembers(tripId).then((res) => res.data),
    enabled: !!trip?.id,
  });

  const transferMutation = useMutation({
    mutationFn: (newHostId) => transferTripHost(trip.id, newHostId),
    onSuccess: async (_response, newHostId) => {
      const nextHost = (membersQuery.data || []).find(
        (member) => Number(member.user_id) === Number(newHostId)
      );
      setMemberActionError('');
      setMemberActionNotice(`Host ownership transferred${nextHost?.name ? ` to ${nextHost.name}` : ''}.`);
      setSelectedNewHostId('');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['trip', tripId] }),
        queryClient.invalidateQueries({ queryKey: ['trip-members', tripId] }),
        queryClient.invalidateQueries({ queryKey: ['myTrips'] }),
      ]);
    },
    onError: (mutationError) => {
      setMemberActionNotice('');
      setMemberActionError(getRequestError(mutationError));
    },
  });

  const removeMutation = useMutation({
    mutationFn: (memberUserId) => removeTripMember(trip.id, memberUserId),
    onSuccess: async (_response, removedUserId) => {
      const removedMember = (membersQuery.data || []).find(
        (member) => Number(member.user_id) === Number(removedUserId)
      );
      setMemberActionError('');
      setMemberActionNotice(`${removedMember?.name || 'Member'} was removed from the trip.`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['trip-members', tripId] }),
        queryClient.invalidateQueries({ queryKey: ['trip', tripId] }),
        queryClient.invalidateQueries({ queryKey: ['myTrips'] }),
      ]);
    },
    onError: (mutationError) => {
      setMemberActionNotice('');
      setMemberActionError(getRequestError(mutationError));
    },
  });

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
    const target = (membersQuery.data || []).find(
      (member) => Number(member.user_id) === Number(selectedNewHostId)
    );
    const targetName = target?.name || 'this member';
    const confirmed = window.confirm(
      `Transfer host ownership to ${targetName}? You will become a regular member.`
    );
    if (!confirmed) return;
    setMemberActionError('');
    setMemberActionNotice('');
    transferMutation.mutate(Number(selectedNewHostId));
  };

  const handleRemoveMember = (member) => {
    if (removeMutation.isPending) return;
    const confirmed = window.confirm(
      `Remove ${member.name || 'this member'} from the trip? They will lose access to this trip.`
    );
    if (!confirmed) return;
    setMemberActionError('');
    setMemberActionNotice('');
    removeMutation.mutate(Number(member.user_id));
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
  const transferableMembers = members.filter(
    (member) => Number(member.user_id) !== Number(trip.host_id)
  );

  return (
    <div className="trip-page-container">
      <div className="page-header">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <h1>{trip.title}</h1>
            <span className={`badge ${isHost ? 'badge-host' : 'badge-member'}`}>
              {isHost ? 'Host' : 'Member'}
            </span>
          </div>
          <p style={{ color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '4px' }}>
            <MapPin size={16} /> {trip.destination}
          </p>
        </div>
        <div className="page-header-actions">
          <Link to={`/trips/${trip.id}/expenses`} className="btn btn-primary btn-sm">
            <DollarSign size={14} style={{ marginRight: '4px' }} />
            Expenses & Splits
          </Link>
          <Link to="/trips" className="btn btn-secondary btn-sm">
            <ArrowLeft size={14} style={{ marginRight: '4px' }} />
            Back to My Trips
          </Link>
        </div>
      </div>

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
            <p>{isHost ? 'Trip Host' : 'Trip Member'}</p>
          </div>
        </div>

        <div className="trip-description">
          <label>Description</label>
          <p style={{ color: trip.description ? 'var(--text-color)' : 'var(--text-muted)', whiteSpace: 'pre-wrap' }}>
            {trip.description || 'No description provided for this trip.'}
          </p>
        </div>

        {/* Existing invite link plus a locally generated QR code. */}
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
                <label className="trip-field-label">Shareable Link</label>
                <div className="share-link-row" style={{ marginTop: '5px' }}>
                  <input type="text" readOnly value={shareableUrl} className="share-link-input" />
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
              <QRCodeSVG
                value={shareableUrl}
                size={168}
                level="M"
                includeMargin
                title={`Join ${trip.title} on ConvoySync`}
              />
              <span>Scan to open the invite link</span>
            </div>
          </div>
        </div>
      </div>

      {/* Sprint 3: roster plus host-only transfer/removal actions. */}
      <section className="trip-members-panel" aria-labelledby="trip-members-heading">
        <div className="trip-members-heading-row">
          <div>
            <h2 id="trip-members-heading">Trip Members</h2>
            <p>Manage who belongs to this trip and who has host permissions.</p>
          </div>
          <span className="trip-member-count">{membersQuery.isLoading ? '…' : members.length} members</span>
        </div>

        {memberActionError && <div className="trip-management-message error" role="alert">{memberActionError}</div>}
        {memberActionNotice && <div className="trip-management-message success" role="status">{memberActionNotice}</div>}

        {membersQuery.isLoading ? (
          <p className="trip-members-empty">Loading members…</p>
        ) : membersQuery.isError ? (
          <p className="trip-management-message error" role="alert">{getRequestError(membersQuery.error)}</p>
        ) : (
          <div className="trip-members-list">
            {members.map((member) => {
              const memberIsHost = Number(member.user_id) === Number(trip.host_id);
              const isCurrentUser = Number(member.user_id) === Number(user?.id);
              return (
                <div className="trip-member-row" key={member.user_id}>
                  <div className="trip-member-identity">
                    <span className="trip-member-avatar" aria-hidden="true">
                      {(member.name || 'M').trim().charAt(0).toUpperCase()}
                    </span>
                    <div>
                      <strong>{member.name || `Member #${member.user_id}`}{isCurrentUser ? ' (You)' : ''}</strong>
                      <span>{memberIsHost ? 'Trip host' : 'Trip member'}</span>
                    </div>
                  </div>
                  <div className="trip-member-actions">
                    {memberIsHost ? (
                      <span className="trip-role-pill host"><Crown size={13} /> Host</span>
                    ) : (
                      <span className="trip-role-pill">Member</span>
                    )}
                    {isHost && !memberIsHost && (
                      <button
                        type="button"
                        className="btn btn-remove-member btn-sm"
                        onClick={() => handleRemoveMember(member)}
                        disabled={removeMutation.isPending}
                        aria-label={`Remove ${member.name || 'member'} from trip`}
                      >
                        <UserMinus size={14} /> Remove
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            {members.length === 0 && <p className="trip-members-empty">No members found for this trip.</p>}
          </div>
        )}

        {isHost && !membersQuery.isLoading && !membersQuery.isError && transferableMembers.length > 0 && (
          <form className="trip-transfer-form" onSubmit={handleTransferHost}>
            <div>
              <label htmlFor="new-trip-host">Transfer host ownership</label>
              <p>The selected member becomes the host. Your role changes to Member.</p>
            </div>
            <div className="trip-transfer-controls">
              <select
                id="new-trip-host"
                value={selectedNewHostId}
                onChange={(event) => setSelectedNewHostId(event.target.value)}
                required
              >
                <option value="">Select a member</option>
                {transferableMembers.map((member) => (
                  <option key={member.user_id} value={member.user_id}>
                    {member.name || `Member #${member.user_id}`}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="btn btn-primary btn-sm"
                disabled={!selectedNewHostId || transferMutation.isPending}
              >
                {transferMutation.isPending ? 'Transferring…' : 'Transfer Host'}
              </button>
            </div>
          </form>
        )}

        {!isHost && (
          <p className="trip-member-permission-note">Only the trip host can transfer ownership or remove members.</p>
        )}
      </section>

      <ConvoyTracker tripId={trip.id} tripTitle={trip.title} />
    </div>
  );
};

export default TripDetails;
