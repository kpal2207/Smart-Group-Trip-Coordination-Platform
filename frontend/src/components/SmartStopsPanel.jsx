import React, { useMemo } from 'react';
import { Coffee, Fuel, MapPin, Navigation } from 'lucide-react';
import { buildSmartStops, SMART_STOP_CATEGORIES } from '../utils/smartStops';

const CATEGORY_META = {
  [SMART_STOP_CATEGORIES.REGROUP]: { label: 'Regroup', Icon: Navigation },
  [SMART_STOP_CATEGORIES.FUEL]: { label: 'Fuel / Rest', Icon: Fuel },
  [SMART_STOP_CATEGORIES.REST]: { label: 'Arrival', Icon: Coffee },
};

const SmartStopsPanel = ({
  trip,
  origin = null,
  destination = null,
  isHost = false,
  isTripEnded = false,
  isOffline = false,
  onSelectAsMeetingPoint = null,
}) => {
  const stops = useMemo(
    () => buildSmartStops({ trip, origin, destination }),
    [trip, origin, destination]
  );

  return (
    <section
      className="trip-detail-card smart-stops-panel"
      aria-labelledby="smart-stops-heading"
      data-testid="smart-stops-panel"
      style={{ marginTop: '18px' }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap', marginBottom: '12px' }}>
        <div>
          <h3 id="smart-stops-heading" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
            <MapPin size={17} /> Smart Stops &amp; Waypoints
          </h3>
          <p style={{ margin: '4px 0 0', fontSize: '0.84rem', color: 'var(--text-muted)' }}>
            Suggested regroup, fuel, and arrival checkpoints along your convoy route.
          </p>
        </div>
        <span className="badge badge-member">{stops.length} {stops.length === 1 ? 'stop' : 'stops'}</span>
      </div>

      {stops.length === 0 ? (
        <p style={{ color: 'var(--text-muted)', fontSize: '0.88rem', margin: 0 }}>
          Set a trip meeting point to generate Smart Stops along the convoy route.
        </p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {stops.map((stop) => {
            const meta = CATEGORY_META[stop.category] || CATEGORY_META[SMART_STOP_CATEGORIES.REST];
            const Icon = meta.Icon;
            return (
              <div
                key={stop.id}
                data-testid={`smart-stop-${stop.id}`}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '10px',
                  padding: '10px 12px',
                  borderRadius: '10px',
                  border: '1px solid var(--border-color, rgba(148,163,184,0.25))',
                  background: 'rgba(15, 23, 42, 0.04)',
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 600, fontSize: '0.9rem' }}>
                    <Icon size={15} />
                    <span>{stop.name}</span>
                  </div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                    {stop.description} ({stop.latitude.toFixed(4)}, {stop.longitude.toFixed(4)})
                  </div>
                </div>
                {isHost && !isTripEnded && typeof onSelectAsMeetingPoint === 'function' && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={isOffline}
                    title={isOffline ? 'Unavailable while offline' : 'Use this stop in the meeting-point picker'}
                    onClick={() => onSelectAsMeetingPoint(stop)}
                  >
                    Use as Meeting Point
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};

export default SmartStopsPanel;
