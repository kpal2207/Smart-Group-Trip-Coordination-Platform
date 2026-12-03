import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BarChart3, Check, Lock, Plus } from 'lucide-react';
import { closePoll, getPolls, openPoll, voteInPoll } from '../api/collaboration';
import { requestErrorText } from '../utils/collaboration';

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
    const options = String(form.get('options')).split('\n').map((option) => option.trim()).filter(Boolean);
    change.mutate(() => openPoll(tripId, { question: form.get('question'), options }));
  };

  return (
    <section className="collab-card collab-card--polls" aria-labelledby="trip-polls-heading">
      <header className="collab-card__header">
        <h2 id="trip-polls-heading"><BarChart3 size={16} aria-hidden="true" /> Polls
          {polls.isSuccess && <span className="collab-count">{polls.data.length}</span>}
        </h2>
        {isHost && canWrite && !showForm && (
          <button type="button" className="btn btn-secondary btn-sm collab-pill-btn" onClick={() => { change.reset(); setShowForm(true); }}>
            <Plus size={14} aria-hidden="true" /> New poll
          </button>
        )}
      </header>
      <div className="collab-card__body">
        {change.isError && <p className="error-text" role="alert">{requestErrorText(change.error, 'Could not save your change.')}</p>}
        {showForm && isHost && canWrite && (
          <form className="collab-form" aria-label="New poll" onSubmit={create}>
            <fieldset disabled={change.isPending}>
              <input className="input" name="question" required pattern={'.*\\S.*'} maxLength={200} placeholder="Question" aria-label="Question" autoFocus />
              <textarea className="input" name="options" required rows={4} maxLength={1608} placeholder={'One option per line (2–8)'} aria-label="Options (2–8, one per line)" />
              <div className="collab-form__actions">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowForm(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary btn-sm">Open poll</button>
              </div>
            </fieldset>
          </form>
        )}
        {polls.isPending && <div role="status" aria-label="Loading polls"><span className="skeleton collab-skeleton" /></div>}
        {polls.isError && (
          <div className="collab-empty" role="alert">
            <p>Polls couldn’t be loaded.</p>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => polls.refetch()}>Retry</button>
          </div>
        )}
        {polls.isSuccess && polls.data.length === 0 && !showForm && (
          <div className="collab-empty"><BarChart3 size={22} aria-hidden="true" /><p>{isHost ? 'No polls yet. Ask the group to decide something.' : 'No polls yet.'}</p></div>
        )}
        <div className="collab-poll-list stagger">
          {polls.isSuccess && polls.data.map((poll) => {
            const total = poll.vote_counts.reduce((sum, count) => sum + count, 0);
            const canVote = canWrite && !poll.closed;
            return (
              <article key={poll.id} className="collab-poll">
                <header>
                  <h3>{poll.question}</h3>
                  <div className="collab-poll__meta">
                    <span className={`collab-tag ${poll.closed ? '' : 'is-open'}`}>
                      {poll.closed ? <><Lock size={11} aria-hidden="true" /> Closed</> : 'Open'}
                    </span>
                    <span className="collab-tag">{total} {total === 1 ? 'vote' : 'votes'}</span>
                  </div>
                </header>
                <ul className="collab-poll__options">
                  {poll.options.map((option, index) => {
                    const count = poll.vote_counts[index];
                    const percent = total ? Math.round((count / total) * 100) : 0;
                    const mine = poll.my_vote === index;
                    return (
                      <li key={option}>
                        <button type="button" className={`collab-poll__option ${mine ? 'is-mine' : ''}`}
                          disabled={!canVote || change.isPending || mine}
                          aria-label={canVote ? `Vote for ${option}${mine ? ' (your vote)' : ''}` : `${option}: ${count} votes`}
                          aria-pressed={mine}
                          onClick={() => change.mutate(() => voteInPoll(tripId, poll.id, index))}>
                          <span className="collab-poll__bar" style={{ transform: `scaleX(${percent / 100})` }} aria-hidden="true" />
                          <span className="collab-poll__check" aria-hidden="true">{mine && <Check size={12} />}</span>
                          <span className="collab-poll__label">{option}</span>
                          <span className="collab-poll__percent">{percent}%</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
                {isHost && canWrite && !poll.closed && (
                  <button type="button" className="btn btn-ghost btn-sm" disabled={change.isPending}
                    onClick={() => change.mutate(() => closePoll(tripId, poll.id))}>Close poll</button>
                )}
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
