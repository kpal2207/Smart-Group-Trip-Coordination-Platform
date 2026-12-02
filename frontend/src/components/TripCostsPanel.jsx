import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Trash2 } from 'lucide-react';
import { exportTripExpenses, getTripCosts, removeTripSpendingCap, setTripSpendingCap } from '../api/costs';
import { downloadBlob } from '../utils/downloadBlob';

const amountLabel = (currency, value) => `${currency} ${Number(value).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function TripCostsPanel({ tripId, userId, canEdit }) {
  const queryClient = useQueryClient();
  const queryKey = ['tripCosts', tripId, userId];
  const costs = useQuery({
    queryKey,
    queryFn: ({ signal }) => getTripCosts(tripId, { signal }).then(({ data }) => data),
    enabled: Boolean(tripId && userId),
  });
  const capChange = useMutation({
    mutationFn: ({ currency, amount }) => amount == null
      ? removeTripSpendingCap(tripId, currency)
      : setTripSpendingCap(tripId, currency, amount),
    onSuccess: () => queryClient.invalidateQueries({ queryKey }),
  });
  const csvDownload = useMutation({
    mutationFn: async () => {
      const { data } = await exportTripExpenses(tripId);
      downloadBlob(data, `trip-${tripId}-expenses.csv`);
    },
  });

  const saveCap = (event) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const currency = String(fields.get('currency')).trim().toUpperCase();
    const amount = String(fields.get('amount')).trim();
    capChange.mutate({ currency, amount });
    event.currentTarget.reset();
  };

  return (
    <section className="trip-costs-panel" aria-labelledby="trip-costs-title">
      <header className="trip-costs-header">
        <div>
          <p className="trip-costs-eyebrow">Trip budget</p>
          <h2 id="trip-costs-title">Spending by currency</h2>
          <p className="trip-costs-description">Recorded expenses are grouped by currency so totals stay comparable.</p>
        </div>
        <button type="button" className="btn btn-secondary btn-sm trip-costs-export"
          disabled={csvDownload.isPending} onClick={() => csvDownload.mutate()}>
          <Download size={15} aria-hidden="true" />
          {csvDownload.isPending ? 'Preparing CSV…' : 'Export CSV'}
        </button>
      </header>

      {csvDownload.isError && <p className="trip-costs-feedback error-text" role="alert">Could not export expenses. Try again.</p>}
      {costs.isPending && <p className="trip-costs-feedback" role="status">Loading spending totals…</p>}
      {costs.isError && <p className="trip-costs-feedback" role="alert">Could not load spending. <button type="button" className="btn btn-secondary btn-sm" onClick={() => costs.refetch()}>Retry</button></p>}
      {capChange.isError && <p className="trip-costs-feedback error-text" role="alert">Could not save the cap. Use a positive amount and a three-letter currency code.</p>}

      {canEdit && (
        <form className="trip-costs-cap-form" aria-label="Set spending cap" onSubmit={saveCap}>
          <label>Currency code
            <input name="currency" placeholder="INR" pattern="[A-Za-z]{3}" maxLength={3} autoComplete="off" required />
          </label>
          <label>Spending cap
            <input name="amount" type="number" min="0.01" max="9999999999.99" step="0.01" placeholder="25000.00" required />
          </label>
          <button type="submit" className="btn btn-primary btn-sm" disabled={capChange.isPending}>
            {capChange.isPending ? 'Saving…' : 'Save cap'}
          </button>
        </form>
      )}

      {costs.isSuccess && costs.data.length === 0 && <p className="trip-costs-empty">No expenses or spending caps have been recorded yet.</p>}
      {costs.isSuccess && costs.data.length > 0 && (
        <div className="trip-costs-grid">
          {costs.data.map(({ currency, recorded_total, spending_cap, categories }) => {
            const total = Number(recorded_total);
            const cap = spending_cap == null ? null : Number(spending_cap);
            const percent = cap ? Math.min((total / cap) * 100, 100) : 0;
            return (
              <article className="trip-cost-currency-card" key={currency}>
                <div className="trip-cost-currency-heading">
                  <span className="trip-cost-currency-code">{currency}</span>
                  <strong>{amountLabel(currency, total)}</strong>
                </div>
                <p className="trip-cost-caption">Recorded total</p>
                {cap !== null && (
                  <div className="trip-cost-cap">
                    <div className="trip-cost-cap-label">
                      <span>Cap {amountLabel(currency, cap)}</span>
                      <strong className={total > cap ? 'over-cap' : ''}>{total > cap ? 'Over cap' : `${Math.round(percent)}% used`}</strong>
                    </div>
                    <div className={`trip-cost-progress ${total > cap ? 'over-cap' : ''}`} role="progressbar" aria-label={`${currency} cap used`} aria-valuenow={Math.min(Math.round(percent), 100)} aria-valuemin="0" aria-valuemax="100">
                      <span style={{ width: `${percent}%` }} />
                    </div>
                    {canEdit && <button type="button" className="trip-cost-remove-cap" disabled={capChange.isPending}
                      onClick={() => capChange.mutate({ currency, amount: null })}>
                      <Trash2 size={14} aria-hidden="true" /> Remove cap
                    </button>}
                  </div>
                )}
                <ul className="trip-cost-category-list" aria-label={`${currency} category totals`}>
                  {categories.map(({ category, amount }) => (
                    <li key={category}><span>{category}</span><strong>{amountLabel(currency, amount)}</strong></li>
                  ))}
                </ul>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
