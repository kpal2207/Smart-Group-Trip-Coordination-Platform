import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, LoaderCircle, Sparkles, X } from 'lucide-react';
import { applyAIItineraryDraft, draftAIItinerary } from '../api/aiPlanner';
import { itineraryQueryKey } from '../api/itinerary';
import './ai-itinerary-assistant.css';

const paceLabels = {
  relaxed: 'Relaxed',
  balanced: 'Balanced',
  packed: 'Packed',
};

const getErrorMessage = (error) => {
  const detail = error?.response?.data?.detail;
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) return detail.map((item) => item.msg).filter(Boolean).join(' ');
  return 'Could not create an itinerary draft. Please try again.';
};
const dateLabel = (value) => new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeZone: 'UTC' })
  .format(new Date(`${value}T00:00:00Z`));

export default function AIItineraryAssistant({ trip, userId, canApply, existingStops, onApplied }) {
  const queryClient = useQueryClient();
  const [groupSize, setGroupSize] = useState('2');
  const [interests, setInterests] = useState('');
  const [pace, setPace] = useState('balanced');
  const [budget, setBudget] = useState('');
  const [draft, setDraft] = useState(null);
  const [success, setSuccess] = useState('');

  const generate = useMutation({
    mutationFn: () => draftAIItinerary(trip.id, {
      group_size: Number(groupSize), interests: interests.trim(), pace, budget: budget.trim(),
    }).then((response) => response.data),
    onSuccess: (result) => {
      setSuccess('');
      setDraft(result);
    },
  });

  const apply = useMutation({
    mutationFn: () => applyAIItineraryDraft(trip.id, draft.stops),
    onSuccess: async () => {
      setDraft(null);
      setSuccess('The confirmed stops were added to the itinerary.');
      await queryClient.invalidateQueries({ queryKey: itineraryQueryKey(trip.id, userId) });
      await onApplied?.();
    },
  });

  const clearDraft = () => {
    setDraft(null);
    generate.reset();
    apply.reset();
    setSuccess('');
  };

  return (
    <section className="ai-itinerary" aria-labelledby="ai-itinerary-title">
      <div className="ai-itinerary__heading">
        <span className="ai-itinerary__icon"><Sparkles size={18} aria-hidden="true" /></span>
        <div>
          <p className="ai-itinerary__eyebrow">Gemini trip planner</p>
          <h2 id="ai-itinerary-title">Draft this trip’s itinerary</h2>
        </div>
      </div>
      <p className="ai-itinerary__intro">
        Gemini uses the trip dates, destination, existing stops, and your preferences to suggest a day-by-day plan.
      </p>

      {!draft && (
        <form className="ai-itinerary__form" onSubmit={(event) => { event.preventDefault(); generate.mutate(); }}>
          <div className="ai-itinerary__fields">
            <label>
              Planned group size
              <input type="number" min="1" max="100" value={groupSize}
                onChange={(event) => setGroupSize(event.target.value)} required />
            </label>
            <label>
              Travel pace
              <select value={pace} onChange={(event) => setPace(event.target.value)}>
                {Object.entries(paceLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className="ai-itinerary__wide">
              Interests and must-dos
              <textarea value={interests} maxLength={800} rows={2}
                onChange={(event) => setInterests(event.target.value)}
                placeholder="Street food, beaches, museums, easy walks…" />
            </label>
            <label className="ai-itinerary__wide">
              Budget guidance <span className="ai-itinerary__optional">(optional)</span>
              <input value={budget} maxLength={200} onChange={(event) => setBudget(event.target.value)}
                placeholder="e.g. ₹15,000 per person, excluding travel" />
            </label>
          </div>
          {generate.isError && <p className="ai-itinerary__error" role="alert">{getErrorMessage(generate.error)}</p>}
          <button className="btn btn-primary" type="submit" disabled={generate.isPending || !groupSize || Number(groupSize) < 1 || Number(groupSize) > 100}>
            {generate.isPending ? <><LoaderCircle size={16} className="ai-itinerary__spinner" aria-hidden="true" /> Drafting…</> : <><Sparkles size={16} aria-hidden="true" /> Generate draft</>}
          </button>
          <p className="ai-itinerary__privacy">
            Trip details and these preferences are sent to Gemini. Nothing is saved until you review and confirm the draft.
          </p>
        </form>
      )}

      {draft && (
        <div className="ai-itinerary__preview">
          <div className="ai-itinerary__preview-heading">
            <p>{draft.stops.length} suggested {draft.stops.length === 1 ? 'stop' : 'stops'} · {existingStops.length} existing {existingStops.length === 1 ? 'stop' : 'stops'} kept</p>
            <button type="button" className="ai-itinerary__icon-button" onClick={clearDraft} aria-label="Discard itinerary draft">
              <X size={18} aria-hidden="true" />
            </button>
          </div>
          <ol className="ai-itinerary__stops">
            {draft.stops.map((stop, index) => (
              <li key={`${stop.stop_date}-${stop.local_time || ''}-${index}`}>
                <div className="ai-itinerary__stop-time">
                  <time dateTime={stop.stop_date}>{dateLabel(stop.stop_date)}</time>
                  {stop.local_time && <span>{stop.local_time}</span>}
                </div>
                <div>
                  <h3>{stop.title}</h3>
                  {stop.location && <p className="ai-itinerary__location">{stop.location}</p>}
                  {stop.notes && <p>{stop.notes}</p>}
                </div>
              </li>
            ))}
          </ol>
          <p className="ai-itinerary__disclaimer">{draft.note}</p>
          {apply.isError && <p className="ai-itinerary__error" role="alert">{getErrorMessage(apply.error)}</p>}
          <div className="ai-itinerary__actions">
            <button type="button" className="btn btn-secondary" onClick={clearDraft} disabled={apply.isPending}>Discard draft</button>
            {canApply && (
              <button type="button" className="btn btn-primary" onClick={() => apply.mutate()} disabled={apply.isPending}>
                {apply.isPending ? 'Adding stops…' : <><Check size={16} aria-hidden="true" /> Add to itinerary</>}
              </button>
            )}
          </div>
          {!canApply && <p className="ai-itinerary__privacy">Only the trip host can add these stops to the shared itinerary.</p>}
        </div>
      )}
      {success && <p className="ai-itinerary__success" role="status">{success}</p>}
    </section>
  );
}
