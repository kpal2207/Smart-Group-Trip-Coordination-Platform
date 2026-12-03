import React from 'react';
import { Link } from 'react-router-dom';
import { CalendarDays, Navigation, Wallet } from 'lucide-react';
import BrandMark from './ui/BrandMark';
import DestinationArt from './ui/DestinationArt';

/** Editorial side panel for sign-in and sign-up (decorative on small screens). */
const AuthLeftPanel = () => (
  <aside className="auth-live-panel" aria-label="About ConvoySync">
    <DestinationArt
      destination="Himalaya mountain pass"
      title="ConvoySync"
      className="auth-panel-art"
      loading="eager"
      showLocationBadge={false}
    />
    <div className="auth-panel-scrim" />
    <div className="auth-panel-content">
      <Link to="/" className="auth-panel-brand"><BrandMark />ConvoySync</Link>
      <div>
        <h2 className="auth-pitch-title">Every road trip, <em>in sync.</em></h2>
        <ul className="auth-panel-points">
          <li><CalendarDays size={16} aria-hidden="true" />One shared plan for the whole group</li>
          <li><Navigation size={16} aria-hidden="true" />Live convoy map with regroup alerts</li>
          <li><Wallet size={16} aria-hidden="true" />Fair cost splitting, settled in fewer payments</li>
        </ul>
      </div>
    </div>
  </aside>
);

export default AuthLeftPanel;
