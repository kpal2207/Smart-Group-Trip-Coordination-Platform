import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { addTripNote, deleteTripNote, getTripNotes } from '../api/collaboration';
import TripChatPanel from './TripChatPanel';
import TripNotesPanel from './TripNotesPanel';
import TripLinksPanel from './TripLinksPanel';
import TripPollPanel from './TripPollPanel';
import '../styles/trip-lists-collaboration.css';

/**
 * Collaboration board: Chat | Notes | Links, with Polls under Notes and Links.
 *
 * Notes and links are the same records on the server (a note may carry a URL),
 * so one query feeds both columns: a link-only post shows under Links, a note
 * with text shows under Notes (with its link chip), and every post with a URL
 * is also listed under Links.
 */
export default function TripCollaborationPanel({ tripId, userId, isHost, canWrite }) {
  const queryClient = useQueryClient();
  const notesKey = ['trip-notes', tripId, userId];
  const notes = useQuery({
    queryKey: notesKey,
    staleTime: 0,
    refetchInterval: 60_000, // server change signals refresh notes sooner
    queryFn: ({ signal }) => getTripNotes(tripId, { signal }).then(({ data }) => data),
  });
  const addPost = useMutation({
    mutationFn: (payload) => addTripNote(tripId, payload),
    networkMode: 'always',
    onSettled: () => queryClient.invalidateQueries({ queryKey: notesKey }),
  });
  const removePost = useMutation({
    mutationFn: (noteId) => deleteTripNote(tripId, noteId),
    networkMode: 'always',
    onSettled: () => queryClient.invalidateQueries({ queryKey: notesKey }),
  });
  const canDelete = (post) => canWrite && (isHost || Number(post.author_id) === Number(userId));
  const shared = { notes, addPost, removePost, canWrite, canDelete, userId };

  return (
    <div className="collab-board">
      <TripChatPanel tripId={tripId} userId={userId} canWrite={canWrite} />
      <TripNotesPanel {...shared} />
      <TripLinksPanel {...shared} />
      <TripPollPanel tripId={tripId} userId={userId} isHost={isHost} canWrite={canWrite} />
    </div>
  );
}
