import React from 'react';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ErrorBoundary from '../ui/ErrorBoundary';
import { FeedbackProvider, useFeedback } from '../ui/FeedbackProvider';
import TripCard from '../TripCard';
import DestinationArt from '../ui/DestinationArt';
import { tripPhase } from '../../utils/tripTiming';

afterEach(cleanup);

function iso(offset) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

describe('ErrorBoundary', () => {
  it('contains a crashing panel and lets the user retry', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let shouldThrow = true;
    function Fragile() {
      if (shouldThrow) throw new Error('boom: secret internal detail');
      return <p>Recovered panel</p>;
    }
    render(<ErrorBoundary><Fragile /></ErrorBoundary>);
    expect(screen.getByRole('alert').textContent).toContain('stopped working');
    expect(screen.queryByText(/secret internal detail/)).toBeNull();
    shouldThrow = false;
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(screen.getByText('Recovered panel')).toBeTruthy();
  });
});

describe('confirmation dialog', () => {
  function Harness({ onResult }) {
    const { confirm } = useFeedback();
    return (
      <button type="button" onClick={async () => onResult(await confirm({
        title: 'Remove Mei?', body: 'They lose access.', confirmLabel: 'Remove member', tone: 'danger',
      }))}>Remove</button>
    );
  }

  it('is a labelled modal that focuses Cancel and resolves with the choice', async () => {
    const results = [];
    render(<FeedbackProvider><Harness onResult={(value) => results.push(value)} /></FeedbackProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Remove Mei?' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(document.activeElement.textContent).toBe('Cancel');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Remove member' })); });
    expect(results).toEqual([true]);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('Escape cancels', async () => {
    const results = [];
    render(<FeedbackProvider><Harness onResult={(value) => results.push(value)} /></FeedbackProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await act(async () => { fireEvent.keyDown(document, { key: 'Escape' }); });
    expect(results).toEqual([false]);
  });

  it('toasts announce politely and can be dismissed', async () => {
    function Notifier() {
      const { notify } = useFeedback();
      return <button type="button" onClick={() => notify('Booking saved')}>Save</button>;
    }
    render(<FeedbackProvider><Notifier /></FeedbackProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const region = screen.getByText('Booking saved').closest('[aria-live]');
    expect(region.getAttribute('aria-live')).toBe('polite');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText('Booking saved')).toBeNull();
  });
});

describe('TripCard', () => {
  const base = { id: 7, title: 'Konkan coast', destination: 'Goa', trip_code: 'ABCD1234', host_id: 1, status: 'active' };

  it('shows live status, dates, the join code and links to the trip', () => {
    const trip = { ...base, start_date: iso(-1), end_date: iso(2) };
    expect(tripPhase(trip)).toBe('live');
    render(<MemoryRouter><TripCard trip={trip} userId={1} /></MemoryRouter>);
    expect(screen.getByRole('link', { name: 'Open Konkan coast' }).getAttribute('href')).toBe('/trips/7');
    expect(screen.getByText(/Live · Day 2 of 4/)).toBeTruthy();
    expect(screen.getByText('Host')).toBeTruthy();
    expect(screen.getByText('ABCD1234')).toBeTruthy();
  });

  it('marks ended trips and hides the host label for members', () => {
    render(<MemoryRouter><TripCard trip={{ ...base, start_date: iso(-9), end_date: iso(-7) }} userId={2} /></MemoryRouter>);
    expect(screen.getByText('Ended')).toBeTruthy();
    expect(screen.queryByText('Host')).toBeNull();
    expect(screen.getByRole('article').getAttribute('data-phase')).toBe('ended');
  });
});

describe('DestinationArt', () => {
  it('renders destination photography for Nashik and Goa without SVG artwork', () => {
    const { container, rerender } = render(<DestinationArt destination="Nashik, Maharashtra" title="Nashik" />);
    const img = container.querySelector('img');
    expect(img).toBeTruthy();
    expect(img.getAttribute('src')).toBe('/images/destinations/nashik.jpg');
    expect(container.querySelector('svg')).toBeNull();

    rerender(<DestinationArt destination="Goa, India" title="Goa" />);
    expect(container.querySelector('img').getAttribute('src')).toBe('/images/destinations/goa-coast.jpg');
  });

  it('labels nearby-region photos with their actual location', () => {
    const { container } = render(<DestinationArt destination="Igatpuri, Maharashtra" title="Monsoon Drive" />);
    expect(container.querySelector('img').getAttribute('src')).toBe('/images/destinations/western-ghats.jpg');
    expect(screen.getByText('Nearby: Western Ghats, Maharashtra')).toBeTruthy();
  });

  it('falls back to the neutral travel photo when an image URL fails to load', () => {
    const { container } = render(
      <DestinationArt destination="Nashik, Maharashtra" coverUrl="https://invalid.example/broken.jpg" />,
    );
    const img = container.querySelector('img');
    expect(img.getAttribute('src')).toBe('https://invalid.example/broken.jpg');
    fireEvent.error(img);
    expect(img.getAttribute('src')).toBe('/images/destinations/neutral-road.jpg');
    expect(container.querySelector('.destination-art').getAttribute('data-photo-fallback')).toBe('true');
  });
});
