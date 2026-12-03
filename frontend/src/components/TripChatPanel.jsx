import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUp, MessageCircle } from 'lucide-react';
import { getTripChat, sendTripChatMessage } from '../api/collaboration';
import { initialsOf } from './Navbar';

const PAGE_SIZE = 50;
const dayFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });

function dayLabel(date) {
  const today = new Date();
  const yesterday = new Date(Date.now() - 86_400_000);
  if (date.toDateString() === today.toDateString()) return 'Today';
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return dayFormat.format(date);
}

export default function TripChatPanel({ tripId, userId, canWrite }) {
  const queryClient = useQueryClient();
  const queryKey = ['trip-chat', tripId, userId];
  const [message, setMessage] = useState('');
  const [earlier, setEarlier] = useState([]);
  const [hasEarlier, setHasEarlier] = useState(true);
  const logRef = useRef(null);
  const stickToBottomRef = useRef(true);
  const lastIdRef = useRef(null);

  const recent = useQuery({
    queryKey, staleTime: 0, refetchInterval: 30_000, // new messages arrive via server change signals
    queryFn: ({ signal }) => getTripChat(tripId, { signal }).then(({ data }) => data),
  });
  const send = useMutation({
    networkMode: 'always', mutationFn: (body) => sendTripChatMessage(tripId, body),
    onSuccess: () => { setMessage(''); stickToBottomRef.current = true; return queryClient.invalidateQueries({ queryKey }); },
  });
  const history = useMutation({
    networkMode: 'always', mutationFn: (beforeId) => getTripChat(tripId, { beforeId }).then(({ data }) => data),
    onSuccess: (entries) => {
      setHasEarlier(entries.length === PAGE_SIZE);
      stickToBottomRef.current = false;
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
  const newestId = posts.at(-1)?.id ?? null;

  // Follow new messages only while the reader is already at the bottom.
  useLayoutEffect(() => {
    const log = logRef.current;
    if (!log || newestId === lastIdRef.current) return;
    lastIdRef.current = newestId;
    if (stickToBottomRef.current) log.scrollTop = log.scrollHeight;
  }, [newestId]);

  const onScroll = () => {
    const log = logRef.current;
    if (log) stickToBottomRef.current = log.scrollHeight - log.scrollTop - log.clientHeight < 48;
  };

  const submit = (event) => {
    event.preventDefault();
    const body = message.trim();
    if (body && !send.isPending) send.mutate(body);
  };

  let lastDay = null;
  return (
    <section className="collab-card collab-card--chat" aria-labelledby="trip-chat-heading">
      <header className="collab-card__header">
        <h2 id="trip-chat-heading"><MessageCircle size={16} aria-hidden="true" /> Chat</h2>
      </header>
      <div className="collab-chat__log" ref={logRef} onScroll={onScroll}>
        {recent.isPending && (
          <div className="collab-chat__skeleton" role="status" aria-label="Loading messages">
            <span className="skeleton" /><span className="skeleton is-mine" /><span className="skeleton" />
          </div>
        )}
        {recent.isError && (
          <div className="collab-empty" role="alert">
            <p>Messages couldn’t be loaded.</p>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => recent.refetch()}>Retry</button>
          </div>
        )}
        {recent.isSuccess && !posts.length && (
          <div className="collab-empty">
            <MessageCircle size={22} aria-hidden="true" />
            <p>No messages yet. Say hello to the group.</p>
          </div>
        )}
        {recent.isSuccess && posts.length >= PAGE_SIZE && hasEarlier && (
          <button type="button" className="btn btn-ghost btn-sm collab-chat__older" disabled={history.isPending}
            onClick={() => history.mutate(posts[0].id)}>
            {history.isPending ? 'Loading…' : 'Load older messages'}
          </button>
        )}
        {history.isError && <p role="alert" className="error-text">Could not load older messages.</p>}
        {posts.length > 0 && (
          <ol className="collab-chat__messages" aria-label="Messages">
            {posts.map((post) => {
              const created = new Date(post.created_at);
              const day = created.toDateString();
              const showDay = day !== lastDay;
              lastDay = day;
              const mine = Number(post.author_id) === Number(userId);
              const author = mine ? 'You' : post.author ?? 'Former member';
              return (
                <React.Fragment key={post.id}>
                  {showDay && <li className="collab-chat__day" aria-hidden="true"><span>{dayLabel(created)}</span></li>}
                  <li className={`collab-chat__message ${mine ? 'is-mine' : ''}`}>
                    {!mine && <span className="avatar" aria-hidden="true">{initialsOf(author)}</span>}
                    <div className="collab-chat__bubble-wrap">
                      {!mine && <span className="collab-chat__author">{author}</span>}
                      <p className="collab-chat__bubble"><span className="sr-only">{author}: </span>{post.body}</p>
                      <time dateTime={post.created_at} title={created.toLocaleString()}>{timeFormat.format(created)}</time>
                    </div>
                  </li>
                </React.Fragment>
              );
            })}
          </ol>
        )}
      </div>
      {canWrite ? (
        <form className="collab-chat__composer" aria-label="Send a trip message" onSubmit={submit}>
          <textarea
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) submit(event);
            }}
            maxLength={1000}
            rows={1}
            placeholder="Type a message…"
            aria-label="Message"
            disabled={send.isPending}
          />
          <button type="submit" className="collab-chat__send" disabled={!message.trim() || send.isPending} aria-label="Send message">
            <ArrowUp size={18} aria-hidden="true" />
          </button>
        </form>
      ) : (
        <p className="collab-card__readonly">This trip has ended. Chat is read-only.</p>
      )}
      {send.isError && (
        <p role="alert" className="error-text collab-chat__error">
          {typeof send.error?.response?.data?.detail === 'string' ? send.error.response.data.detail : 'Could not send your message.'}
        </p>
      )}
    </section>
  );
}
