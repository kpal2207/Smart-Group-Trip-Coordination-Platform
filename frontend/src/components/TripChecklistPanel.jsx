import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createChecklistItem, deleteChecklistItem, getChecklist, setChecklistCompletion, updateChecklistItem } from '../api/checklists';

export default function TripChecklistPanel({ trip, userId, members, isHost, canWrite, kind }) {
  const queryClient = useQueryClient();
  const queryKey = ['trip-checklist', trip.id, userId, kind];
  const packing = kind === 'packing';
  const itemLabel = packing ? 'item' : 'task';
  const [editor, setEditor] = useState(null);
  const [deleteId, setDeleteId] = useState(null);
  const tasks = useQuery({
    queryKey, staleTime: 0,
    queryFn: ({ signal }) => getChecklist(trip.id, kind, { signal }).then(({ data }) => data),
  });
  const change = useMutation({
    mutationFn: ({ request }) => request(), networkMode: 'always',
    onSuccess: (_, { closesEditor }) => { if (closesEditor) setEditor(null); setDeleteId(null); },
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });
  const membersById = new Map(members.map((member) => [Number(member.user_id), member.name]));
  const canManage = isHost && canWrite;
  const edit = (item) => { change.reset(); setDeleteId(null); setEditor(item); };

  const save = (event) => {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    const payload = {
      title: fields.title, assignee_id: fields.assignee_id ? Number(fields.assignee_id) : null,
      due_date: fields.due_date || null, quantity: packing ? Number(fields.quantity) : null,
    };
    change.mutate({
      request: () => editor.id ? updateChecklistItem(trip.id, kind, editor.id, payload) : createChecklistItem(trip.id, kind, payload),
      closesEditor: true,
    });
  };

  return (
    <section className="trip-plan" aria-labelledby="trip-tasks-title">
      <div className="trip-plan-heading">
        <h2 id="trip-tasks-title">{packing ? 'Packing' : 'Tasks'}</h2>
        {canManage && !editor && tasks.isSuccess && <button type="button" className="btn btn-primary btn-sm" onClick={() => edit({})}>Add {itemLabel}</button>}
      </div>
      {tasks.isPending && <p role="status">Loading list…</p>}
      {tasks.isError && <p role="alert">Could not load the list. <button type="button" className="btn btn-secondary btn-sm" onClick={() => tasks.refetch()}>Retry</button></p>}
      {change.isPending && <p role="status">Saving {itemLabel}…</p>}
      {change.isError && <p role="alert" className="error-text">{typeof change.error?.response?.data?.detail === 'string' ? change.error.response.data.detail : `Could not save ${itemLabel}.`}</p>}
      {editor && canManage && (
        <form className="trip-plan-editor" aria-label={`${editor.id ? 'Edit' : 'Add'} ${itemLabel}`} onSubmit={save}>
          <fieldset disabled={change.isPending}>
            <label className="trip-plan-wide">{packing ? 'Item' : 'Task'}<input name="title" required pattern={'.*\\S.*'} maxLength={200} defaultValue={editor.title} autoFocus /></label>
            <label>{packing ? 'Who will bring it' : 'Assigned to'}<select name="assignee_id" required={packing} defaultValue={editor.assignee_id ?? ''}>
              <option value="">{packing ? 'Choose a member' : 'Unassigned'}</option>
              {members.map((member) => <option key={member.user_id} value={member.user_id}>{member.name}</option>)}
            </select></label>
            {packing ? <label>Quantity<input name="quantity" type="number" min="1" max="999" defaultValue={editor.quantity ?? 1} required /></label>
              : <label>Due date (optional)<input name="due_date" type="date" defaultValue={editor.due_date ?? ''} /></label>}
            <div className="trip-plan-actions trip-plan-wide">
              <button type="submit" className="btn btn-primary btn-sm">Save {itemLabel}</button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => edit(null)}>Cancel</button>
            </div>
          </fieldset>
        </form>
      )}
      {tasks.isSuccess && tasks.data.length === 0 && !editor && <p className="trip-plan-empty">No {packing ? 'packing items' : 'tasks'} yet.</p>}
      {tasks.isSuccess && tasks.data.length > 0 && <ul className="saved-places-list">
        {tasks.data.map((item) => (
          <li key={item.id}>
            <label className="trip-checklist-row">
              <input type="checkbox" checked={item.completed} disabled={change.isPending || !canWrite || (!isHost && Number(item.assignee_id) !== Number(userId))}
                onChange={(event) => {
                  const completed = event.target.checked;
                  change.mutate({ request: () => setChecklistCompletion(trip.id, kind, item.id, completed) });
                }} />
              <strong>{item.title}</strong>
            </label>
            <p>{item.assignee_id ? membersById.get(Number(item.assignee_id)) ?? 'Former member' : 'Unassigned'}
              {packing && <> · Quantity {item.quantity} · {item.completed ? 'Packed' : 'Still to pack'}</>}
              {item.due_date && <> · Due <time dateTime={item.due_date}>{item.due_date}</time></>}
            </p>
            {canManage && !editor && <div className="trip-plan-actions">
              {deleteId === item.id ? <>
                <button type="button" className="btn btn-secondary btn-sm trip-plan-delete" disabled={change.isPending} onClick={() => change.mutate({ request: () => deleteChecklistItem(trip.id, kind, item.id) })}>Confirm deletion</button>
                <button type="button" className="btn btn-secondary btn-sm" disabled={change.isPending} onClick={() => setDeleteId(null)}>Cancel</button>
              </> : <>
                <button type="button" className="btn btn-secondary btn-sm" aria-label={`Edit ${item.title}`} disabled={change.isPending} onClick={() => edit(item)}>Edit</button>
                <button type="button" className="btn btn-secondary btn-sm" aria-label={`Delete ${item.title}`} disabled={change.isPending} onClick={() => setDeleteId(item.id)}>Delete</button>
              </>}
            </div>}
          </li>
        ))}
      </ul>}
    </section>
  );
}
