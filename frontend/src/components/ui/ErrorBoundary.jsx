import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

/**
 * Catches rendering errors so one broken panel never blanks the whole app.
 * `resetKey` (for example the current URL) clears the error on navigation.
 */
export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('Interface error caught by boundary:', error, info?.componentStack);
  }

  componentDidUpdate(previousProps) {
    if (this.state.error && previousProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  render() {
    if (!this.state.error) return this.props.children;
    const { title = 'This part of ConvoySync stopped working', compact = false } = this.props;
    return (
      <div className={compact ? 'empty-state' : 'page page--narrow'} role="alert">
        <div className={compact ? '' : 'empty-state'}>
          <span className="empty-state__icon" aria-hidden="true"><AlertTriangle size={22} /></span>
          <p className="empty-state__title">{title}</p>
          <p className="empty-state__text">
            Your trip data is safe. Try again, or reload the page if the problem continues.
          </p>
          <div className="btn-group" style={{ justifyContent: 'center' }}>
            <button type="button" className="btn btn-primary" onClick={() => this.setState({ error: null })}>
              <RotateCcw size={16} aria-hidden="true" /> Try again
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => window.location.reload()}>
              Reload page
            </button>
          </div>
        </div>
      </div>
    );
  }
}
