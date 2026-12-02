import React, { useState } from 'react';
import TripPollPanel from './TripPollPanel';
import TripNotesPanel from './TripNotesPanel';
import TripChatPanel from './TripChatPanel';
import '../styles/trip-lists-collaboration.css';

const views = [
  { id: 'polls', label: 'Polls', Panel: TripPollPanel },
  { id: 'notes', label: 'Notes & links', Panel: TripNotesPanel },
  { id: 'chat', label: 'Chat', Panel: TripChatPanel },
];

export default function TripCollaborationPanel(props) {
  const [view, setView] = useState('polls');
  const { Panel } = views.find(({ id }) => id === view);
  return (
    <div className="trip-plan">
      <div className="trip-plan-actions" role="group" aria-label="Collaboration section">
        {views.map(({ id, label }) => <button type="button" key={id} aria-pressed={view === id}
          className={`btn btn-sm ${view === id ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setView(id)}>{label}</button>)}
      </div>
      <Panel {...props} />
    </div>
  );
}
