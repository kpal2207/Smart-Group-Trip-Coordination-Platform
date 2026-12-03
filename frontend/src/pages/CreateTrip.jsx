import React, { useState } from 'react';
import { ArrowLeft, CalendarDays, MapPin } from 'lucide-react';
import DestinationArt from '../components/ui/DestinationArt';
import { formatTripDates } from '../utils/tripTiming';
import { Link, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { createTrip, updateTripMeetingPoint } from '../api/trip';
import LocationPicker from '../components/LocationPicker';

const CreateTrip = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [formData, setFormData] = useState({
    title: '',
    description: '',
    destination: '',
    start_date: '',
    end_date: '',
    rsvp_deadline: '',
  });

  const [destinationPin, setDestinationPin] = useState(null);
  const [useAsMeetingPoint, setUseAsMeetingPoint] = useState(true);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [meetingPointWarning, setMeetingPointWarning] = useState('');
  const [errors, setErrors] = useState({});
  const [apiError, setApiError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [createdTrip, setCreatedTrip] = useState(null);

  const [copyCodeSuccess, setCopyCodeSuccess] = useState(false);
  const [copyLinkSuccess, setCopyLinkSuccess] = useState(false);

  const validate = () => {
    const errs = {};
    if (!formData.title.trim()) {
      errs.title = 'Title is required.';
    } else if (formData.title.trim().length > 200) {
      errs.title = 'Title must be at most 200 characters.';
    }

    if (!formData.destination.trim()) {
      errs.destination = 'Destination is required.';
    } else if (formData.destination.trim().length > 200) {
      errs.destination = 'Destination must be at most 200 characters.';
    }

    if (!formData.start_date) {
      errs.start_date = 'Start date is required.';
    }

    if (!formData.end_date) {
      errs.end_date = 'End date is required.';
    } else if (formData.start_date && formData.end_date < formData.start_date) {
      errs.end_date = 'End date cannot be before start date.';
    }

    return errs;
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
    if (errors[name]) {
      setErrors((prev) => ({ ...prev, [name]: '' }));
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setApiError('');

    const validationErrors = validate();
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors);
      return;
    }
    setErrors({});

    setIsSubmitting(true);
    try {
      const payload = {
        title: formData.title.trim(),
        destination: formData.destination.trim(),
        description: formData.description.trim() ? formData.description.trim() : null,
        start_date: formData.start_date,
        end_date: formData.end_date,
        rsvp_deadline: formData.rsvp_deadline ? new Date(formData.rsvp_deadline).toISOString() : null,
      };

      const res = await createTrip(payload);
      let created = res.data;
      setMeetingPointWarning('');
      if (destinationPin && useAsMeetingPoint) {
        try {
          const updated = await updateTripMeetingPoint(created.id, {
            meeting_point_name: destinationPin.name.slice(0, 200),
            meeting_point_lat: destinationPin.latitude,
            meeting_point_lng: destinationPin.longitude,
          });
          created = updated?.data?.id ? updated.data : created;
        } catch {
          setMeetingPointWarning('The trip was created, but the meeting point could not be saved. Set it from the trip’s Overview tab.');
        }
      }
      setCreatedTrip(created);
      queryClient.invalidateQueries({ queryKey: ['myTrips'] });
    } catch (err) {
      const detail = err.response?.data?.detail;
      if (typeof detail === 'string') {
        setApiError(detail);
      } else if (Array.isArray(detail)) {
        setApiError(detail.map((d) => d.msg).join(', '));
      } else {
        setApiError('Failed to create trip. Please try again.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCopyCode = async () => {
    if (!createdTrip?.trip_code) return;
    try {
      await navigator.clipboard.writeText(createdTrip.trip_code);
      setCopyCodeSuccess(true);
      setTimeout(() => setCopyCodeSuccess(false), 2500);
    } catch {
      setCopyCodeSuccess(false);
    }
  };

  const shareableUrl = createdTrip ? `${window.location.origin}/trips/join/${createdTrip.trip_code}` : '';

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

  if (createdTrip) {
    return (
      <div className="page page--narrow">
        <div className="created-trip card card--flush">
          <div className="created-trip__art"><DestinationArt destination={createdTrip.destination} title={createdTrip.title} /></div>
          <div className="created-trip__body">
            <span className="badge badge--live">Trip created</span>
            <h1 className="page-title">{createdTrip.title}</h1>
            <p className="page-subtitle">{createdTrip.destination} · {formatTripDates(createdTrip)}</p>
            {meetingPointWarning && <div className="alert alert-warning" role="status">{meetingPointWarning}</div>}

            <div className="trip-share-box">
              <h2 className="card-title">Invite your crew</h2>
              <p className="card-subtitle">Friends join with this code or link. Only people you share it with can join.</p>
              <div className="code-display-row">
                <span className="trip-code-large">{createdTrip.trip_code}</span>
                <button type="button" onClick={handleCopyCode} className="btn btn-secondary btn-sm">
                  {copyCodeSuccess ? 'Copied' : 'Copy code'}
                </button>
              </div>
              <label className="field-label" htmlFor="share-link">Invite link</label>
              <div className="share-link-row">
                <input id="share-link" type="text" readOnly value={shareableUrl} className="share-link-input input" />
                <button type="button" onClick={handleCopyLink} className="btn btn-primary btn-sm">
                  {copyLinkSuccess ? 'Link copied' : 'Copy link'}
                </button>
              </div>
              <p className="sr-only" role="status">{copyLinkSuccess ? 'Link copied to clipboard' : copyCodeSuccess ? 'Code copied to clipboard' : ''}</p>
            </div>

            <div className="btn-group">
              <button type="button" onClick={() => navigate(`/trips/${createdTrip.id}?tab=plan`)} className="btn btn-primary">
                Start planning
              </button>
              <button type="button" onClick={() => navigate('/trips')} className="btn btn-secondary">All trips</button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const preview = {
    title: formData.title || 'Your next trip',
    destination: formData.destination || 'Somewhere new',
    start_date: formData.start_date,
    end_date: formData.end_date || formData.start_date,
  };

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <Link to="/trips" className="trip-workspace-back"><ArrowLeft size={15} aria-hidden="true" /> All trips</Link>
          <h1 className="page-title">Plan a new trip</h1>
          <p className="page-subtitle">Start with the basics. You can add the itinerary, bookings and lists with your group afterwards.</p>
        </div>
      </header>

      <div className="create-trip">
        <form onSubmit={handleSubmit} className="card create-trip__form" noValidate>
          {apiError && <div className="alert alert-error" role="alert">{apiError}</div>}
          <div className="form-group">
            <label htmlFor="title">Trip name</label>
            <input id="title" name="title" type="text" value={formData.title} onChange={handleChange}
              aria-invalid={Boolean(errors.title)} aria-describedby={errors.title ? 'title-error' : undefined} maxLength={200} placeholder="e.g. Konkan coast road trip" autoComplete="off" />
            {errors.title && <span id="title-error" className="error-text" role="alert">{errors.title}</span>}
          </div>
          <div className="form-group">
            <label htmlFor="destination">Destination</label>
            <input id="destination" name="destination" type="text" value={formData.destination} onChange={handleChange}
              aria-invalid={Boolean(errors.destination)} aria-describedby={errors.destination ? 'destination-error' : undefined} maxLength={200} placeholder="e.g. Goa, India" />
            {errors.destination && <span id="destination-error" className="error-text" role="alert">{errors.destination}</span>}
            <div className="destination-pin-row">
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPickerOpen(true)}>
                {destinationPin ? 'Change map pin' : 'Find on map'}
              </button>
              {destinationPin && (
                <>
                  <span className="field-hint">Pinned at {destinationPin.latitude.toFixed(4)}, {destinationPin.longitude.toFixed(4)}</span>
                  <label className="destination-pin-check">
                    <input type="checkbox" checked={useAsMeetingPoint} onChange={(event) => setUseAsMeetingPoint(event.target.checked)} />
                    Use this pin as the meeting point
                  </label>
                </>
              )}
            </div>
            {pickerOpen && (
              <LocationPicker
                open
                title="Find your destination"
                confirmLabel="Use this destination"
                initialValue={destinationPin}
                onClose={() => setPickerOpen(false)}
                onConfirm={(picked) => {
                  setPickerOpen(false);
                  setDestinationPin(picked);
                  setFormData((prev) => ({ ...prev, destination: (picked.name || prev.destination).slice(0, 200) }));
                  setErrors((prev) => ({ ...prev, destination: '' }));
                }}
              />
            )}
          </div>
          <div className="form-row">
          <div className="form-group">
            <label htmlFor="start_date">Start date</label>
            <input id="start_date" name="start_date" type="date" value={formData.start_date} onChange={handleChange}
              aria-invalid={Boolean(errors.start_date)} aria-describedby={errors.start_date ? 'start_date-error' : undefined} />
            {errors.start_date && <span id="start_date-error" className="error-text" role="alert">{errors.start_date}</span>}
          </div>
          <div className="form-group">
            <label htmlFor="end_date">End date</label>
            <input id="end_date" name="end_date" type="date" value={formData.end_date} onChange={handleChange}
              aria-invalid={Boolean(errors.end_date)} aria-describedby={errors.end_date ? 'end_date-error' : undefined} min={formData.start_date || undefined} />
            {errors.end_date && <span id="end_date-error" className="error-text" role="alert">{errors.end_date}</span>}
          </div>
          </div>
          <div className="form-group">
            <label htmlFor="rsvp_deadline">RSVP deadline <span className="field-hint">(optional)</span></label>
            <input id="rsvp_deadline" name="rsvp_deadline" type="datetime-local" value={formData.rsvp_deadline} onChange={handleChange} />
            <span className="field-hint">After this, members can no longer change whether they’re coming.</span>
          </div>
          <div className="form-group">
            <label htmlFor="description">Description <span className="field-hint">(optional)</span></label>
            <textarea id="description" name="description" rows={4} placeholder="What’s the plan? Who’s driving?"
              value={formData.description} onChange={handleChange} />
          </div>
          <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={isSubmitting}>
            {isSubmitting ? 'Creating trip…' : 'Create trip'}
          </button>
        </form>

        <aside className="create-trip__preview" aria-label="Preview">
          <span className="eyebrow">Preview</span>
          <article className="trip-tile">
            <div className="trip-tile__media"><DestinationArt destination={preview.destination} title={preview.title} /></div>
            <div className="trip-tile__body">
              <h2 className="trip-tile__title">{preview.title}</h2>
              <p className="trip-tile__meta"><MapPin size={14} aria-hidden="true" />{preview.destination}</p>
              <p className="trip-tile__meta"><CalendarDays size={14} aria-hidden="true" />{preview.start_date ? formatTripDates(preview) : 'Pick your dates'}</p>
            </div>
          </article>
          <p className="field-hint">Artwork is chosen from the destination: coastlines, mountains, cities and more.</p>
        </aside>
      </div>
    </div>
  );
};

export default CreateTrip;
