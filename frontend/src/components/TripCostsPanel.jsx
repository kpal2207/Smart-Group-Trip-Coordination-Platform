import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { exportTripExpenses, getTripCosts, removeTripCap, setTripCap } from '../api/costs';
import { downloadBlob } from '../utils/downloadBlob';
import { formatMoney } from '../utils/money';

const amountLabel = (currency, value) => formatMoney(value, currency);

export default function TripCostsPanel({ tripId, userId, canEdit }) {
  const queryClient = useQueryClient();
  const queryKey = ['trip-costs', tripId, userId];
  const costs = useQuery({
    queryKey, staleTime: 0,
    queryFn: ({ signal }) => getTripCosts(tripId, { signal }).then(({ data }) => data),
  });
  const change = useMutation({
    networkMode: 'always', mutationFn: (request) => request(),
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });
  const saveCap = (event) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    change.mutate(() => setTripCap(tripId, fields.get('currency').trim().toUpperCase(), fields.get('amount')));
  };
  const download = useMutation({
    mutationFn: async () => {
      const { data } = await exportTripExpenses(tripId);
      downloadBlob(data, `trip-${tripId}-expenses.csv`);
    },
    networkMode: 'always',
  });

  return (
    <section className="trip-planner-schedule trip-plan" aria-labelledby="trip-costs-title">
      <div className="trip-plan-heading">
        <h2 id="trip-costs-title">Spending by category</h2>
        <button type="button" className="btn btn-secondary btn-sm" disabled={download.isPending} onClick={() => download.mutate()}>Export expenses CSV</button>
      </div>
      {download.isError && <p role="alert">Could not download expenses.</p>}
      {costs.isPending && <p role="status">Loading spending…</p>}
      {costs.isError && <p role="alert">Could not load spending. <button type="button" className="btn btn-secondary btn-sm" onClick={() => costs.refetch()}>Retry</button></p>}
      {change.isError && <p role="alert" className="error-text">Could not save the spending cap. Enter a three-letter currency code and a positive amount.</p>}
      {canEdit && <form className="trip-plan-editor" aria-label="Set spending cap" onSubmit={saveCap}>
        <fieldset disabled={change.isPending}>
          <legend>Set or update a spending cap</legend>
          <label>Currency code<input name="currency" placeholder="INR" pattern="[A-Za-z]{3}" maxLength={3} required /></label>
          <label>Cap amount<input name="amount" type="number" min="0.01" max="9999999999.99" step="0.01" required /></label>
          <div className="trip-plan-wide"><button type="submit" className="btn btn-primary btn-sm">Save cap</button></div>
        </fieldset>
      </form>}
      {costs.isSuccess && costs.data.length === 0 && <p className="trip-plan-empty">No recorded spending or caps yet.</p>}
      {costs.isSuccess && costs.data.map(({ currency, recorded_total, spending_cap, categories }) => <article key={currency} className="trip-plan-day">
        <div className="trip-plan-heading">
          <h3>{currency}</h3>
          <strong>{amountLabel(currency, recorded_total)} recorded</strong>
        </div>
        {spending_cap !== null && <div className="trip-plan-actions">
          <span>Cap {amountLabel(currency, spending_cap)}{Number(recorded_total) > Number(spending_cap) && ' · Over cap'}</span>
          {canEdit && <button type="button" className="btn btn-secondary btn-sm" disabled={change.isPending}
            onClick={() => change.mutate(() => removeTripCap(tripId, currency))}>Remove {currency} cap</button>}
        </div>}
        <ul className="saved-places-list">
          {categories.map(({ category, amount }) => <li className="trip-plan-heading" key={category}><span>{category}</span><span>{amountLabel(currency, amount)}</span></li>)}
        </ul>
      </article>)}
    </section>
  );
}
