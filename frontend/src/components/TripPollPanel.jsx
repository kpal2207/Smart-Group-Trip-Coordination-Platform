import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { closePoll, getPolls, openPoll, voteInPoll } from '../api/collaboration';

export default function TripPollPanel({ tripId, userId, canWrite, isHost }) {
  const queryClient = useQueryClient();
  const queryKey = ['trip-polls', tripId, userId];
  const [showForm, setShowForm] = useState(false);
  const polls = useQuery({
    queryKey, staleTime: 0, refetchInterval: 60_000, // votes arrive via server change signals
    queryFn: ({ signal }) => getPolls(tripId, { signal }).then(({ data }) => data),
  });
  const change = useMutation({
    mutationFn: (request) => request(), networkMode: 'always',
    onSuccess: () => setShowForm(false), onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });

  const create = (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const options = form.get('options').split('\n').map((option) => option.trim()).filter(Boolean);
    change.mutate(() => openPoll(tripId, { question: form.get('question'), options }));
  };
  const error = change.error?.response?.data?.detail;

  return (
    <section className="trip-plan" aria-labelledby="trip-polls-heading">
      <div className="trip-plan-heading">
        <h2 id="trip-polls-heading">Polls</h2>
        {isHost && canWrite && !showForm && <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowForm(true)}>New poll</button>}
      </div>
      {polls.isPending && <p role="status">Loading polls…</p>}
      {polls.isError && <p role="alert">Could not load polls. <button type="button" className="btn btn-secondary btn-sm" onClick={() => polls.refetch()}>Retry</button></p>}
      {change.isError && <p className="error-text" role="alert">{typeof error === 'string' ? error : error?.[0]?.msg ?? 'Could not save your change.'}</p>}
      {showForm && isHost && canWrite && (
        <form className="trip-plan-editor" aria-label="New poll" onSubmit={create}>
          <fieldset disabled={change.isPending}>
            <label className="trip-plan-wide">Question<input name="question" required pattern={'.*\\S.*'} maxLength={200} /></label>
            <label className="trip-plan-wide">Options (2–8, one per line)<textarea name="options" required rows={4} maxLength={1608} /></label>
            <div className="trip-plan-actions trip-plan-wide">
              <button type="submit" className="btn btn-primary btn-sm">Open poll</button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowForm(false)}>Cancel</button>
            </div>
          </fieldset>
        </form>
      )}
      {polls.isSuccess && polls.data.length === 0 && !showForm && <p className="trip-plan-empty">No polls yet.</p>}
      {polls.isSuccess && polls.data.map((poll) => <article key={poll.id} className="trip-plan-day">
        <div className="trip-plan-heading">
          <h3>{poll.question}</h3>
          <span>{poll.closed ? 'Closed' : 'Open'}</span>
        </div>
        <ul className="saved-places-list">
          {poll.options.map((option, index) => <li key={option} className="trip-plan-heading">
            <span>{option} · {poll.vote_counts[index]} {poll.vote_counts[index] === 1 ? 'vote' : 'votes'}{poll.my_vote === index && ' · Your vote'}</span>
            {canWrite && !poll.closed && <button type="button" className="btn btn-secondary btn-sm" disabled={change.isPending || poll.my_vote === index}
              aria-label={`Vote for ${option}`} onClick={() => change.mutate(() => voteInPoll(tripId, poll.id, index))}>Vote</button>}
          </li>)}
        </ul>
        {isHost && canWrite && !poll.closed && <button type="button" className="btn btn-secondary btn-sm" disabled={change.isPending}
          onClick={() => change.mutate(() => closePoll(tripId, poll.id))}>Close poll</button>}
      </article>)}
    </section>
  );
}
