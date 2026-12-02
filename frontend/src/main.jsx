import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App.jsx';
import './styles/index.css';
import { registerServiceWorker } from './utils/registerServiceWorker';
import { warmUpBackend } from './utils/apiResilience';
import { API_URL } from './api/auth';
import { ThemeProvider } from './context/ThemeContext';

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }
  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }
  componentDidCatch(error, errorInfo) {
    console.error('App Crash Error:', error, errorInfo);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div style={{ padding: '24px', color: '#dc3545', fontFamily: 'sans-serif', maxWidth: '600px', margin: '40px auto', background: '#fff', borderRadius: '8px', boxShadow: '0 2px 8px rgba(0,0,0,0.1)' }}>
          <h2>Application Error</h2>
          <pre style={{ whiteSpace: 'pre-wrap', background: '#f8d7da', padding: '12px', borderRadius: '4px', fontSize: '13px', marginTop: '12px' }}>
            {this.state.error?.stack || this.state.error?.toString()}
          </pre>
          <p style={{ marginTop: '12px', color: '#666', fontSize: '14px' }}>Check the browser developer console (F12) for the full stack trace.</p>
        </div>
      );
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary>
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
