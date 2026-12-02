import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { CheckCircle2, AlertTriangle, X } from 'lucide-react';

const FeedbackContext = createContext(null);

/**
 * App-wide confirmation dialogs and toasts.
 *
 *   const { confirm, notify } = useFeedback();
 *   if (await confirm({ title, body, confirmLabel, tone: 'danger' })) { ... }
 *   notify('Saved', 'success');
 *
 * The dialog is a real modal: focus moves into it, Escape cancels, Tab stays
 * inside, and focus returns to the control that opened it.
 */
export function FeedbackProvider({ children }) {
  const [dialog, setDialog] = useState(null);
  const [toasts, setToasts] = useState([]);
  const dialogRef = useRef(null);
  const returnFocusRef = useRef(null);

  const confirm = useCallback((options) => new Promise((resolve) => {
    returnFocusRef.current = document.activeElement;
    setDialog({ tone: 'default', confirmLabel: 'Confirm', cancelLabel: 'Cancel', ...options, resolve });
  }), []);

  const close = useCallback((result) => {
    setDialog((current) => {
      current?.resolve(result);
      return null;
    });
    requestAnimationFrame(() => returnFocusRef.current?.focus?.());
  }, []);

  const notify = useCallback((message, tone = 'success') => {
    const id = Math.random().toString(36).slice(2);
    setToasts((current) => [...current.slice(-2), { id, message, tone }]);
    setTimeout(() => setToasts((current) => current.filter((toast) => toast.id !== id)), 5000);
  }, []);

  useEffect(() => {
    if (!dialog) return undefined;
    const node = dialogRef.current;
    node?.querySelector('[data-autofocus]')?.focus();
    const onKey = (event) => {
      if (event.key === 'Escape') { event.preventDefault(); close(false); }
      if (event.key === 'Tab' && node) {
        const focusable = node.querySelectorAll('button, [href], input, select, textarea');
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [dialog, close]);

  return (
    <FeedbackContext.Provider value={{ confirm, notify }}>
      {children}
      {dialog && (
        <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) close(false); }}>
          <div className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="dialog-title"
            aria-describedby="dialog-body" ref={dialogRef}>
            <h2 id="dialog-title" className="dialog__title">{dialog.title}</h2>
            <p id="dialog-body" className="dialog__body">{dialog.body}</p>
            <div className="dialog__actions">
              <button type="button" className="btn btn-secondary" onClick={() => close(false)} data-autofocus>
                {dialog.cancelLabel}
              </button>
              <button type="button" className={`btn ${dialog.tone === 'danger' ? 'btn-danger' : 'btn-primary'}`}
                onClick={() => close(true)}>
                {dialog.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
      <div className="toast-region" role="status" aria-live="polite">
        {toasts.map(({ id, message, tone }) => (
          <div key={id} className={`toast toast--${tone}`}>
            {tone === 'error' ? <AlertTriangle size={16} aria-hidden="true" /> : <CheckCircle2 size={16} aria-hidden="true" />}
            <span>{message}</span>
            <button type="button" className="toast__close" aria-label="Dismiss"
              onClick={() => setToasts((current) => current.filter((toast) => toast.id !== id))}><X size={14} /></button>
          </div>
        ))}
      </div>
    </FeedbackContext.Provider>
  );
}

export function useFeedback() {
  const value = useContext(FeedbackContext);
  if (!value) throw new Error('useFeedback must be used inside FeedbackProvider');
  return value;
}
