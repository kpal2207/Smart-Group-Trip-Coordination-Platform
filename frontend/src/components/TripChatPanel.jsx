import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getTripChat, sendTripChatMessage } from '../api/collaboration';

export default function TripChatPanel({ tripId, userId, canWrite }) {
  const queryClient = useQueryClient();
  const queryKey = ['trip-chat', tripId, userId];
  const [message, setMessage] = useState('');
  const [earlier, setEarlier] = useState([]);
  const [hasEarlier, setHasEarlier] = useState(true);
  const recent = useQuery({
    queryKey, staleTime: 0, refetchInterval: 30_000, // new messages arrive via server change signals
    queryFn: ({ signal }) => getTripChat(tripId, { signal }).then(({ data }) => data),
  });
  const send = useMutation({
    networkMode: 'always', mutationFn: (body) => sendTripChatMessage(tripId, body),
    onSuccess: () => { setMessage(''); return queryClient.invalidateQueries({ queryKey }); },
  });
  const history = useMutation({
    networkMode: 'always', mutationFn: (beforeId) => getTripChat(tripId, { beforeId }).then(({ data }) => data),
    onSuccess: (entries) => {
      setHasEarlier(entries.length === 50);
      setEarlier((previous) => [...previous, ...entries]);
    },
  });
  useEffect(() => {
    if (!recent.data) return;
    setEarlier((previous) => previous.length
      ? [...new Map([...previous, ...recent.data].map((entry) => [entry.id, entry])).values()]
      : previous);
  }, [recent.data]);
  const posts = recent.isSuccess ? [...new Map([...earlier, ...recent.data].map((entry) => [entry.id, entry])).values()]
    .sort((a, b) => a.id - b.id) : [];
  return (
    <section className="trip-plan" aria-labelledby="trip-chat-heading">
      <h2 id="trip-chat-heading">Trip chat</h2>
      {recent.isPending && <p role="status">Loading messages…</p>}
      {recent.isError && <p role="alert">Could not load messages. <button type="button" className="btn btn-secondary btn-sm" onClick={() => recent.refetch()}>Retry</button></p>}
      {recent.isSuccess && !posts.length && <p className="trip-plan-empty">No messages yet.</p>}
      {recent.isSuccess && posts.length > 0 && (
        <>
          {posts.length >= 50 && hasEarlier && <div>
            <button type="button" className="btn btn-secondary btn-sm" disabled={history.isPending}
              onClick={() => history.mutate(posts[0].id)}>Load older messages</button>
          </div>}
          {history.isError && <p role="alert">Could not load older messages.</p>}
          <ol className="saved-places-list trip-chat-log" aria-label="Messages">
            {posts.map((post) => <li key={post.id}>
              <strong>{Number(post.author_id) === Number(userId) ? 'You' : post.author ?? 'Former member'}</strong>{' '}
              <time dateTime={post.created_at}>{new Date(post.created_at).toLocaleString()}</time>
              <p className="trip-plan-notes">{post.body}</p>
            </li>)}
          </ol>
        </>
      )}
      {canWrite && <form className="trip-plan-editor" aria-label="Send a trip message" onSubmit={(event) => {
        event.preventDefault();
        if (message.trim()) send.mutate(message.trim());
      }}>
        <fieldset disabled={send.isPending}>
          <label className="trip-plan-wide">Message<textarea value={message} onChange={(event) => setMessage(event.target.value)} maxLength={1000} rows={2} required /></label>
          <div className="trip-plan-wide"><button type="submit" className="btn btn-primary btn-sm" disabled={!message.trim()}>Send message</button></div>
        </fieldset>
      </form>}
      {send.isError && <p role="alert" className="error-text">{typeof send.error?.response?.data?.detail === 'string' ? send.error.response.data.detail : 'Could not send your message.'}</p>}
    </section>
  );
}
