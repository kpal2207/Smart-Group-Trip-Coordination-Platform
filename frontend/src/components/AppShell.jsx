import React, { Suspense } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import Navbar from './Navbar';
import ErrorBoundary from './ui/ErrorBoundary';

export const pageLoading = (
  <div className="loading-container" role="status" aria-live="polite">
    <div className="spinner" aria-hidden="true" />
    <p>Loading…</p>
  </div>
);

/** Signed-in layout: navigation, a skip link, one <main> landmark and error isolation per page. */
export default function AppShell() {
  const location = useLocation();
  return (
    <div className="app-shell has-bottom-nav">
      <a className="skip-link" href="#main">Skip to content</a>
      <Navbar />
      <main id="main" className="app-main" tabIndex={-1}>
        <ErrorBoundary resetKey={location.pathname}>
          <Suspense fallback={pageLoading}>
            <Outlet />
          </Suspense>
        </ErrorBoundary>
      </main>
    </div>
  );
}
