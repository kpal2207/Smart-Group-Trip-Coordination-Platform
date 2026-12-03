import React, { useState, useContext } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RotateCw, ArrowLeft, Plus, Tag, CreditCard, Calendar, CheckCircle2, AlertTriangle, Sparkles, Bell } from 'lucide-react';
import { getTripExpenseDashboard, acceptExpense, nudgePendingMembers } from '../api/expense';
import { AuthContext } from '../context/AuthContext';
import DisputeModal from '../components/DisputeModal';
import SettleUpModal from '../components/SettleUpModal';
import TripCostsPanel from '../components/TripCostsPanel';
import '../styles/expense.css';
import { formatMoney, formatSignedMoney } from '../utils/money';
import { useFeedback } from '../components/ui/FeedbackProvider';

/**
 * ExpenseDashboard Page
 * Central hub for the Expense Management & Splitting Feature.
 * Matches activity diagram:
 * - Active Trip View
 * - 'WHO OWES WHOM' Dashboard
 * - Expense Ledger & Status
 * - Dispute / Acceptance Flow
 * - Settlement & Balance Clearing Flow
 */
const CONFETTI_COLORS = ['accent', 'live', 'highlight', 'warning', 'info', 'ghost'];

const ExpenseDashboard = () => {
  const { tripId } = useParams();
  const { notify } = useFeedback();
  const { user } = useContext(AuthContext);
  const queryClient = useQueryClient();

  const [actionSuccessMsg, setActionSuccessMsg] = useState('');
  const [nudgeErrorMsg, setNudgeErrorMsg] = useState('');
  const [isNudging, setIsNudging] = useState(false);

  // Modals state
  const [disputeModalOpen, setDisputeModalOpen] = useState(false);
  const [disputeModalMode, setDisputeModalMode] = useState('create'); // 'create' | 'review'
  const [activeExpense, setActiveExpense] = useState(null);
  const [activeDispute, setActiveDispute] = useState(null);

  const [settleModalOpen, setSettleModalOpen] = useState(false);
  const [settlePayeeId, setSettlePayeeId] = useState(null);
  const [settleAmount, setSettleAmount] = useState('');
  const [celebration, setCelebration] = useState(0);

  const { data: dashboard, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ['expenseDashboard', tripId],
    queryFn: () => getTripExpenseDashboard(tripId).then((r) => r.data),
    enabled: !!tripId,
  });

  // Lifecycle comes from the server's shared rule (host ended it, or the end
  // date passed); the backend also rejects ended-trip writes on its own.
  const isTripEnded = dashboard?.trip_lifecycle_status === 'ended';
  const canEditCaps = Boolean(dashboard?.is_host && dashboard && !isTripEnded);

  const handleAcceptExpense = async (expenseId) => {
    try {
      await acceptExpense(expenseId);
      setActionSuccessMsg('Expense accepted.');
      queryClient.invalidateQueries({ queryKey: ['expenseDashboard', tripId] });
      setTimeout(() => setActionSuccessMsg(''), 3000);
    } catch (err) {
      notify(err.response?.data?.detail || 'Could not accept this expense. Please try again.', 'error');
    }
  };

  // Open dispute creation modal
  const handleOpenDispute = (expense) => {
    setActiveExpense(expense);
    setDisputeModalMode('create');
    setDisputeModalOpen(true);
  };

  // Open host review modal
  const handleOpenHostReview = (expense) => {
    setActiveExpense(expense);
    const pendingDispute = expense.disputes.find((d) => d.status === 'pending') || expense.disputes[0];
    setActiveDispute(pendingDispute);
    setDisputeModalMode('review');
    setDisputeModalOpen(true);
  };

  // Open settle up modal
  const handleOpenSettleUp = (payeeId = null, amount = '') => {
    setSettlePayeeId(payeeId);
    setSettleAmount(amount);
    setSettleModalOpen(true);
  };

  // Host payment nudge
  const handleNudgeMembers = async () => {
    setIsNudging(true);
    setNudgeErrorMsg('');
    try {
      const res = await nudgePendingMembers(tripId);
      setActionSuccessMsg(res.data?.message || 'Payment reminders sent to unsettled members.');
      setTimeout(() => setActionSuccessMsg(''), 4000);
    } catch (err) {
      setNudgeErrorMsg(err.response?.data?.detail || 'Failed to send payment reminders.');
      setTimeout(() => setNudgeErrorMsg(''), 4000);
    } finally {
      setIsNudging(false);
    }
  };

  const errorMsg = error?.response?.data?.detail || error?.message;

  if (isLoading) {
    return (
      <div className="trip-page-container">
        <div className="loading-container" style={{ height: '300px' }}>
          <div className="spinner"></div>
          <p>Loading expense ledger & balances...</p>
        </div>
      </div>
    );
  }

  if (errorMsg) {
    return (
      <div className="trip-page-container">
        <div className="page-header">
          <Link to={`/trips/${tripId}`} className="btn btn-secondary btn-sm">
            &larr; Back to Trip
          </Link>
        </div>
        <div className="alert alert-error">
          <p>{errorMsg}</p>
        </div>
      </div>
    );
  }

  if (!dashboard) return null;

  // Calculate current user's net position
  const myBalance = dashboard.member_balances.find((b) => b.user_id === user?.id);
  const myNet = myBalance ? parseFloat(myBalance.net_balance) : 0;
  const money = dashboard.currency;
  const mixedCurrencies = dashboard.mixed_currencies;
  const hasExpenses = dashboard.expenses.length > 0;

  return (
    <div className="trip-page-container">
      {/* Top Header */}
      <div className="page-header">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <h1>{dashboard.trip_title} — Expenses</h1>
            <span className={`badge ${isTripEnded ? '' : 'badge--live'}`} data-testid="expense-trip-status">
              {isTripEnded ? 'Trip ended' : 'Active trip'}
            </span>
            {!mixedCurrencies && hasExpenses && dashboard.all_balances_cleared && (
              <span className="badge badge--accent">All settled</span>
            )}
          </div>
          <p style={{ color: 'var(--text-muted)' }}>
            {isTripEnded
              ? 'This trip has ended, so the ledger is read-only. Balances, settle-up payments and CSV export are still available.'
              : 'Shared expense ledger, split tracking and settlements.'}
          </p>
        </div>

        <div className="page-header-actions">
          <button
            type="button"
            onClick={() => refetch()}
            className="btn btn-secondary btn-sm"
            disabled={isFetching}
          >
            <RotateCw size={14} className={isFetching ? 'spin' : ''} style={{ marginRight: '6px' }} />
            {isFetching ? 'Refreshing...' : 'Refresh'}
          </button>
          <Link to={`/trips/${tripId}`} className="btn btn-secondary btn-sm">
            <ArrowLeft size={14} style={{ marginRight: '4px' }} />
            Trip Details
          </Link>
          {dashboard.is_host && !mixedCurrencies && !isTripEnded && (
            <button
              type="button"
              onClick={handleNudgeMembers}
              disabled={isNudging || dashboard.all_balances_cleared}
              className="btn btn-secondary btn-sm"
              title={dashboard.all_balances_cleared ? "All balances cleared" : "Remind members with pending balances"}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}
            >
              <Bell size={14} />
              {isNudging ? 'Sending...' : 'Nudge Payments'}
            </button>
          )}
          <button
            type="button"
            onClick={() => handleOpenSettleUp()}
            disabled={mixedCurrencies || !hasExpenses}
            className="btn btn-secondary btn-sm"
          >
            Settle Up
          </button>
          {!isTripEnded && (
            <Link to={`/trips/${tripId}/expenses/add`} className="btn btn-primary btn-sm">
              <Plus size={14} style={{ marginRight: '4px' }} />
              Add Expense
            </Link>
          )}
        </div>
      </div>

      {actionSuccessMsg && <div className="alert alert-success" style={{ marginBottom: '16px' }}>{actionSuccessMsg}</div>}
      {nudgeErrorMsg && <div className="alert alert-error" style={{ marginBottom: '16px' }}>{nudgeErrorMsg}</div>}

      {mixedCurrencies && (
        <div className="alert alert-warning" role="status">
          This trip has expenses in more than one currency, so balances can’t be combined accurately.
          Settlements and reminders are paused until the expenses use one currency.
        </div>
      )}

      <TripCostsPanel
        tripId={tripId}
        userId={user?.id}
        canEdit={canEditCaps}
      />

      {/* Completion & Pending Status Banners */}
      {!mixedCurrencies && hasExpenses && (dashboard.all_balances_cleared ? (
        <div className="settlement-banner-complete">
          {celebration > 0 && (
            <span key={celebration} className="settlement-confetti" aria-hidden="true">
              {Array.from({ length: 18 }, (_, index) => (
                <i
                  key={index}
                  style={{
                    '--confetti-color': `var(--color-${CONFETTI_COLORS[index % CONFETTI_COLORS.length]})`,
                    '--confetti-x': `${(index - 8.5) * 28}px`,
                    '--confetti-delay': `${(index % 3) * 45}ms`,
                  }}
                />
              ))}
            </span>
          )}
          <div>
            <strong>All settled up.</strong> Every member’s balance is cleared.
          </div>
          <span style={{ fontSize: '0.9rem', fontWeight: 600 }}>Zero Outstanding Debt</span>
        </div>
      ) : (
        <div className="settlement-banner-pending">
          <div>
            <strong>Still to settle:</strong> {formatMoney(dashboard.pending_balance_amount, money)} across the group.
          </div>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            {dashboard.is_host && !isTripEnded && (
              <button
                type="button"
                className="btn btn-sm btn-secondary"
                onClick={handleNudgeMembers}
                disabled={isNudging}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}
              >
                <Bell size={13} />
                {isNudging ? 'Nudging...' : 'Nudge Debtors'}
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => handleOpenSettleUp()}
            >
              Settle Balances
            </button>
          </div>
        </div>
      ))}

      {/* Key Stats Bar */}
      <div className="expense-header-stats">
        <div className="stat-card">
          <div className="stat-card-title">Total Trip Expenses</div>
          <div className="stat-card-value">
            {mixedCurrencies ? 'Mixed currencies' : formatMoney(dashboard.total_expenses, money)}
          </div>
          <div className="stat-card-subtitle">{dashboard.expenses.length} ledger entries</div>
        </div>

        <div className="stat-card">
          <div className="stat-card-title">Your Net Balance</div>
          <div
            className="stat-card-value"
            style={{ color: myNet > 0 ? 'var(--success-color)' : myNet < 0 ? 'var(--error-color)' : 'var(--text-muted)' }}
          >
            {mixedCurrencies ? 'Unavailable' : formatSignedMoney(myNet, money)}
          </div>
          <div className="stat-card-subtitle">
            {mixedCurrencies ? 'Mixed currencies' : myNet > 0 ? 'You are owed money' : myNet < 0 ? 'You owe money' : 'You are settled up'}
          </div>
        </div>

        <div className="stat-card">
          <div className="stat-card-title">Active Members</div>
          <div className="stat-card-value">{dashboard.members.length}</div>
          <div className="stat-card-subtitle">
            {dashboard.is_host ? 'You are Trip Host' : 'Enrolled Member'}
          </div>
        </div>
      </div>

      {/* Main 2-Column Dashboard */}
      <div className="expense-dashboard-grid">
        {/* Left Column: Expense Ledger */}
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
            <h2>Trip Ledger</h2>
            {!isTripEnded && (
              <Link to={`/trips/${tripId}/expenses/add`} className="btn btn-primary btn-sm">
                <Plus size={14} aria-hidden="true" /> Add Expense
              </Link>
            )}
          </div>

          {dashboard.expenses.length === 0 ? (
            <div className="empty-state">
              <h3>No expenses recorded</h3>
              {isTripEnded ? (
                <p>This trip ended without any shared expenses.</p>
              ) : (
                <>
                  <p>Add your first trip expense to begin splitting costs among group members.</p>
                  <Link to={`/trips/${tripId}/expenses/add`} className="btn btn-primary" style={{ marginTop: '10px' }}>
                    Add First Expense
                  </Link>
                </>
              )}
            </div>
          ) : (
            <div className="ledger-container">
              {dashboard.expenses.map((exp) => {
                const mySplit = exp.splits.find((s) => s.user_id === user?.id);
                const isDisputed = exp.status === 'disputed';
                const isAccepted = exp.status === 'accepted';
                const hasPendingDispute = exp.disputes.some((d) => d.status === 'pending');

                return (
                  <div
                    key={exp.id}
                    className={`expense-item-card ${isDisputed ? 'disputed' : ''}`}
                  >
                    <div className="expense-card-top">
                      <div>
                        <div className="expense-card-title">{exp.title}</div>
                        <div className="expense-card-meta">
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}><Tag size={13} /> {exp.category}</span>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}><CreditCard size={13} /> Paid by <strong>{exp.payer_name}</strong></span>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}><Calendar size={13} /> {new Date(exp.created_at).toLocaleDateString()}</span>
                        </div>
                      </div>

                      <div className="expense-amount-badge">
                        <div className="amount">
                          {formatMoney(exp.amount, exp.currency)}
                        </div>
                        <span
                          className={`badge ${
                            isAccepted ? 'badge-member' : isDisputed ? 'badge-host' : ''
                          }`}
                          style={{
                            fontSize: '0.75rem',
                            marginTop: '4px',
                            background: isAccepted
                              ? 'var(--color-live-soft)'
                              : isDisputed
                              ? 'var(--color-danger-soft)'
                              : 'var(--color-warning-soft)',
                            color: isAccepted ? 'var(--success-color)' : isDisputed ? 'var(--error-color)' : 'var(--warning-color)',
                            border: 'none',
                          }}
                        >
                          {isAccepted ? '✓ Accepted' : isDisputed ? '⚠️ Disputed' : '⏳ Pending Review'}
                        </span>
                      </div>
                    </div>

                    {exp.description && (
                      <p style={{ fontSize: '0.9rem', color: 'var(--text-muted)', marginTop: '8px' }}>
                        {exp.description}
                      </p>
                    )}

                    {/* Split Breakdown */}
                    <div className="split-pills">
                      {exp.splits.map((s) => (
                        <div
                          key={s.id}
                          className={`split-pill ${s.is_accepted ? 'accepted' : ''}`}
                        >
                          <span>{s.user_name}:</span>
                          <strong>{formatMoney(s.share_amount, exp.currency)}</strong>
                          {s.is_accepted && <span style={{ color: 'var(--success-color)' }}>✓</span>}
                        </div>
                      ))}
                    </div>

                    {/* Dispute Box if Active */}
                    {isDisputed && (
                      <div className="dispute-alert-box">
                        <h4>⚠️ Expense Disputed</h4>
                        {exp.disputes.map((d) => (
                          <div key={d.id} style={{ marginTop: '4px' }}>
                            <strong>{d.raised_by_name}:</strong> "{d.reason}"
                          </div>
                        ))}

                        {dashboard.is_host && hasPendingDispute && (
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            style={{ marginTop: '10px' }}
                            onClick={() => handleOpenHostReview(exp)}
                          >
                            Review & Resolve Dispute
                          </button>
                        )}
                      </div>
                    )}

                    {/* Member Action Buttons */}
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '12px' }}>
                      {/* Non-payer can dispute or accept */}
                      {mySplit && exp.payer_id !== user?.id && !isAccepted && !isDisputed && (
                        <>
                          {!isTripEnded && (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              style={{ color: 'var(--error-color)' }}
                              onClick={() => handleOpenDispute(exp)}
                            >
                              Dispute Split
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => handleAcceptExpense(exp.id)}
                          >
                            Accept Expense
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Column: Who Owes Whom & Balances */}
        <div>
          {!mixedCurrencies && (
            <>
              {/* Who Owes Whom Card */}
              <div className="trip-detail-card" style={{ marginBottom: '20px' }}>
                <h3 style={{ fontSize: '1.1rem', marginBottom: '8px' }}>Who Owes Whom</h3>
                <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                  Simplified debt transfers calculated automatically:
                </p>

                {dashboard.who_owes_whom.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '16px 0', color: 'var(--success-color)', fontSize: '0.9rem' }}>
                    ✓ All debts are settled!
                  </div>
                ) : (
                  <div className="owes-list">
                    {dashboard.who_owes_whom.map((item, idx) => {
                      const isMeDebtor = user && item.from_user_id === user.id;

                      return (
                        <div key={idx} className="owes-item">
                          <div>
                            <div className="owes-direction">
                              <strong>{item.from_user_name}</strong>
                              <span className="owes-arrow">&rarr;</span>
                              <strong>{item.to_user_name}</strong>
                            </div>
                            <div className="owes-amount">
                              {formatMoney(item.amount, item.currency || money)}
                            </div>
                          </div>

                          {isMeDebtor && (
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              style={{ fontSize: '0.78rem', padding: '4px 10px' }}
                              onClick={() => handleOpenSettleUp(item.to_user_id, item.amount)}
                            >
                              Settle
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Member Net Balances Card */}
              <div className="trip-detail-card" style={{ marginBottom: '20px' }}>
                <h3 style={{ fontSize: '1.1rem', marginBottom: '8px' }}>Member Balances</h3>
                <div className="member-balance-list">
                  {dashboard.member_balances.map((m) => {
                    const net = parseFloat(m.net_balance);
                    return (
                      <div key={m.user_id} className="member-balance-row">
                        <div>
                          <strong>{m.user_name}</strong>
                          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                            Paid {formatMoney(m.total_paid, money)} · Share {formatMoney(m.total_share, money)}
                          </div>
                        </div>
                        <div className={net > 0 ? 'balance-positive' : net < 0 ? 'balance-negative' : 'balance-zero'}>
                          {formatSignedMoney(net, money)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {/* Settlements History Card */}
          <div className="trip-detail-card">
            <h3 style={{ fontSize: '1.1rem', marginBottom: '8px' }}>Settlements Log</h3>
            {dashboard.settlements.length === 0 ? (
              <div style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                No settlements recorded yet.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {dashboard.settlements.map((s) => (
                  <div key={s.id} style={{ fontSize: '0.85rem', padding: '8px', background: 'var(--bg-color)', borderRadius: '4px' }}>
                    <div>
                      <strong>{s.payer_name}</strong> paid <strong>{s.payee_name}</strong>: {formatMoney(s.amount, s.currency || money)}
                    </div>
                    {s.notes && <div style={{ color: 'var(--text-muted)', fontSize: '0.75rem' }}>Note: {s.notes}</div>}
                    <div style={{ color: 'var(--text-muted)', fontSize: '0.72rem', marginTop: '2px' }}>
                      {new Date(s.created_at).toLocaleDateString()}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Dispute Modal */}
      <DisputeModal
        mode={disputeModalMode}
        expense={activeExpense}
        dispute={activeDispute}
        members={dashboard.members}
        isOpen={disputeModalOpen}
        onClose={() => setDisputeModalOpen(false)}
        onSuccess={() => {
          setActionSuccessMsg('Dispute updated successfully.');
          queryClient.invalidateQueries({ queryKey: ['expenseDashboard', tripId] });
        }}
      />

      {/* Settle Up Modal */}
      <SettleUpModal
        key={`${settleModalOpen}:${settlePayeeId ?? ''}:${settleAmount}`}
        tripId={tripId}
        currency={money}
        members={dashboard.members.filter((m) => m.user_id !== user?.id)}
        defaultPayeeId={settlePayeeId}
        defaultAmount={settleAmount}
        isOpen={!mixedCurrencies && settleModalOpen}
        onClose={() => setSettleModalOpen(false)}
        onSuccess={async () => {
          setActionSuccessMsg('Payment recorded and balances updated.');
          const refreshed = await refetch();
          if (
            !dashboard.all_balances_cleared && refreshed.isSuccess &&
            refreshed.data.all_balances_cleared && !refreshed.data.mixed_currencies
          ) {
            setCelebration((previous) => previous + 1);
          }
        }}
      />
    </div>
  );
};

export default ExpenseDashboard;
