import React, { useState } from 'react';
import TripChecklistPanel from './TripChecklistPanel';
import '../styles/trip-lists-collaboration.css';

export default function TripListsPanel(props) {
  const [kind, setKind] = useState('task');
  return (
    <div className="trip-planner-schedule trip-plan">
      <div className="trip-plan-actions" role="group" aria-label="List type">
        <button type="button" className={`btn btn-sm ${kind === 'task' ? 'btn-primary' : 'btn-secondary'}`}
          aria-pressed={kind === 'task'} onClick={() => setKind('task')}>Tasks</button>
        <button type="button" className={`btn btn-sm ${kind === 'packing' ? 'btn-primary' : 'btn-secondary'}`}
          aria-pressed={kind === 'packing'} onClick={() => setKind('packing')}>Packing</button>
      </div>
      <TripChecklistPanel key={kind} kind={kind} {...props} />
    </div>
  );
}
