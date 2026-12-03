import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App.jsx';
import ErrorBoundary from './components/ui/ErrorBoundary';
import { ThemeProvider } from './context/ThemeContext';
import './styles/index.css';
import './styles/motion.css';
import { registerServiceWorker } from './utils/registerServiceWorker';
import { warmUpBackend } from './utils/apiResilience';
import { API_URL } from './api/auth';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary title="ConvoySync could not start">
      <BrowserRouter>
        <ThemeProvider>
          <App />
        </ThemeProvider>
      </BrowserRouter>
    </ErrorBoundary>
  </React.StrictMode>
);

// Do not delay React startup; register the PWA worker only in production builds.
if (typeof window !== 'undefined') {
  registerServiceWorker();
  // Start waking a sleeping backend while the user is still on the landing or
  // login page. Fire-and-forget: failures are ignored.
  if (navigator.onLine !== false) void warmUpBackend({ baseUrl: API_URL });
}
