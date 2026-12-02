import { ArrowLeft } from 'lucide-react';
import React, { useState, useEffect } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { joinTripByCode } from '../api/trip';

const JoinTrip = () => {
  const { tripCode: urlTripCode } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [tripCode, setTripCode] = useState(urlTripCode || '');
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (urlTripCode) {
      setTripCode(urlTripCode.toUpperCase());
    }
  }, [urlTripCode]);

  const handleJoin = async (e) => {
    if (e) e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');

    const cleanCode = tripCode.trim().toUpperCase();

    if (!cleanCode) {
      setErrorMsg('Please enter a trip code.');
      return;
    }

    if (cleanCode.length !== 8) {
      setErrorMsg('Trip code must be exactly 8 characters.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await joinTripByCode(cleanCode);
      const joinedTrip = res.data.trip;
      queryClient.invalidateQueries({ queryKey: ['myTrips'] });
      setSuccessMsg(`Successfully joined "${joinedTrip.title}"! Redirecting to trip details...`);
      setTimeout(() => {
        navigate(`/trips/${joinedTrip.id}`);
      }, 1500);
    } catch (err) {
      const status = err.response?.status;
      const detail = err.response?.data?.detail;

      if (status === 401) {
        setErrorMsg('Authentication required. Please log in to join this trip.');
      } else if (status === 404) {
        setErrorMsg('Trip not found. Please check the trip code.');
      } else if (status === 409) {
        setErrorMsg('You are already a member of this trip.');
      } else if (status === 422) {
        if (Array.isArray(detail)) {
          setErrorMsg(detail.map((d) => d.msg).join(', '));
        } else {
          setErrorMsg('Invalid trip code format. Please check and try again.');
        }
      } else {
        setErrorMsg(typeof detail === 'string' ? detail : 'Failed to join trip. Please try again.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="page page--narrow">
      <header className="page-header">
        <div>
          <Link to="/trips" className="trip-workspace-back"><ArrowLeft size={15} aria-hidden="true" /> All trips</Link>
          <h1 className="page-title">{urlTripCode ? 'You’re invited' : 'Join a trip'}</h1>
          <p className="page-subtitle">
            {urlTripCode
              ? 'Accept the invitation to see the plan, the group and the live convoy.'
              : 'Enter the 8-character code the host shared with you.'}
          </p>
        </div>
      </header>

      <div className="card join-card">
        {errorMsg && <div className="alert alert-error" role="alert">{errorMsg}</div>}
        {successMsg && <div className="alert alert-success" role="status">{successMsg}</div>}

        {urlTripCode ? (
          <div className="join-confirm-card">
            <span className="field-label">Invite code</span>
            <div className="join-code-highlight">{urlTripCode.toUpperCase()}</div>
            <button type="button" onClick={handleJoin} className="btn btn-primary btn-lg btn-block" disabled={isSubmitting}>
              {isSubmitting ? 'Joining…' : 'Join this trip'}
            </button>
            <p className="field-hint">Not the right trip? <Link to="/trips/join">Enter a different code</Link></p>
          </div>
        ) : (
          <form onSubmit={handleJoin} noValidate>
            <div className="form-group">
              <label htmlFor="tripCode">Trip code</label>
              <input
                id="tripCode"
                name="tripCode"
                type="text"
                inputMode="text"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                maxLength={8}
                placeholder="A7B9K2M4"
                value={tripCode}
                onChange={(e) => setTripCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                className="join-code-input"
              />
            </div>
            <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={isSubmitting || tripCode.length === 0}>
              {isSubmitting ? 'Joining…' : 'Join trip'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};

export default JoinTrip;
