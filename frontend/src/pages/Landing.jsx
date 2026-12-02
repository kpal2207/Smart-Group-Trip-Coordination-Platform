import React, { useContext } from 'react';
import { Link, Navigate } from 'react-router-dom';
import {
  ArrowRight, BellRing, CalendarDays, EyeOff, LifeBuoy, MapPinned, Navigation, ShieldCheck, Users, Wallet,
} from 'lucide-react';
import { AuthContext } from '../context/AuthContext';
import ThemeToggle from '../components/ThemeToggle';
import BrandMark from '../components/ui/BrandMark';
import DestinationArt from '../components/ui/DestinationArt';
import '../styles/landing.css';

const FEATURES = [
  { Icon: CalendarDays, title: 'Plan it together', text: 'A shared day-by-day itinerary with stops, bookings, transport, packing lists, polls and notes — one place instead of ten group chats.' },
  { Icon: Navigation, title: 'Drive as one convoy', text: 'Every car on one live map. Know who is ahead, who has fallen behind, and when it is time to regroup.' },
  { Icon: Wallet, title: 'Split costs fairly', text: 'Log fuel, stays and meals as you go. ConvoySync works out who owes whom with the fewest payments.' },
];

const STEPS = [
  { title: 'Create the trip', text: 'Add dates and a destination. You get a short join code and a QR link to share.' },
  { title: 'Invite your crew', text: 'Friends join with the code. Everyone sees the same plan, bookings and lists.' },
  { title: 'Hit the road', text: 'Share live location when you set off, settle up when you are home.' },
];

const FAQ = [
  ['Who can see my location?', 'Only members of that trip, and only while you choose to share. Ghost mode keeps you in the convoy while hiding your exact position.'],
  ['What happens if someone falls behind?', 'When a car is more than 2 km behind the lead vehicle, everyone sees a separation warning so the group can slow down or regroup.'],
  ['Does it work with poor signal?', 'ConvoySync is an installable web app. Trips you have opened stay readable offline, and live features resume when you reconnect.'],
  ['How does SOS work?', 'Hold the SOS button for two seconds. You then have five seconds to cancel before your trip members are alerted with your location. If you are offline, it prepares an SMS instead.'],
  ['Does it cost anything?', 'No. Create as many trips as you like and invite your whole group.'],
];

function ConvoyPreview() {
  const cars = [
    { name: 'Aisha', status: 'Lead · 64 km/h', tone: 'live', x: 70, y: 28 },
    { name: 'Rohan', status: '0.8 km behind', tone: 'live', x: 52, y: 52 },
    { name: 'Mei', status: '2.4 km behind', tone: 'warning', x: 26, y: 78 },
  ];
  return (
    <div className="preview" aria-hidden="true">
      <div className="preview__map">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="preview__route">
          <path d="M18 96 C30 80 22 66 40 58 S62 44 62 32 S78 12 92 6" />
        </svg>
        {cars.map((car) => (
          <span key={car.name} className={`preview__car preview__car--${car.tone}`} style={{ left: `${car.x}%`, top: `${car.y}%` }}>
            <span className="preview__dot" />{car.name}
          </span>
        ))}
        <span className="preview__meet" style={{ left: '84%', top: '10%' }}><MapPinned size={14} />Meeting point</span>
      </div>
      <div className="preview__panel">
        <div className="preview__row"><strong>Konkan coast run</strong><span className="badge badge--live"><span className="status-dot status-dot--live" />Live · Day 2</span></div>
        <div className="preview__alert"><BellRing size={14} />Mei is 2.4 km behind. Slow down to regroup.</div>
        {cars.map((car) => (
          <div key={car.name} className="preview__member">
            <span className="avatar">{car.name[0]}</span>
            <span>{car.name}</span>
            <span className={`preview__status preview__status--${car.tone}`}>{car.status}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

const Landing = () => {
  const { isAuthenticated, loading } = useContext(AuthContext);
  if (!loading && isAuthenticated) return <Navigate to="/home" replace />;

  return (
    <div className="landing">
      <a className="skip-link" href="#main">Skip to content</a>
      <header className="landing-nav">
        <div className="landing-nav__inner">
          <Link to="/" className="navbar-brand"><BrandMark />ConvoySync</Link>
          <nav className="landing-nav__links" aria-label="Page sections">
            <a href="#features">Features</a>
            <a href="#how">How it works</a>
            <a href="#safety">Safety</a>
            <a href="#faq">FAQ</a>
          </nav>
          <div className="landing-nav__actions">
            <ThemeToggle className="btn btn-ghost btn-sm btn-icon" />
            <Link to="/login" className="btn btn-ghost btn-sm">Sign in</Link>
            <Link to="/signup" className="btn btn-primary btn-sm">Get started</Link>
          </div>
        </div>
      </header>

      <main id="main">
        <section className="landing-hero">
          <div className="landing-hero__copy">
            <span className="eyebrow">Group trips, coordinated</span>
            <h1 className="landing-hero__title">Plan together. <em>Travel as one.</em></h1>
            <p className="landing-hero__lead">
              ConvoySync keeps your group’s plan, bookings and costs in one place — then follows you onto the road with a live convoy map, regroup alerts and one-press SOS.
            </p>
            <div className="landing-hero__actions">
              <Link to="/signup" className="btn btn-primary btn-lg">Start planning<ArrowRight size={18} aria-hidden="true" /></Link>
              <Link to="/login" className="btn btn-secondary btn-lg">I have a trip code</Link>
            </div>
            <p className="landing-hero__note"><ShieldCheck size={16} aria-hidden="true" />Free to use · Location shared only with your trip</p>
          </div>
          <div className="landing-hero__visual">
            <div className="landing-hero__art"><DestinationArt destination="Konkan coast, Goa" title="Konkan" /></div>
            <ConvoyPreview />
          </div>
        </section>

        <section id="features" className="landing-section" aria-labelledby="features-title">
          <div className="landing-section__head">
            <span className="eyebrow">Everything in one place</span>
            <h2 id="features-title" className="landing-section__title">From the first idea to the last settle-up</h2>
          </div>
          <div className="landing-features">
            {FEATURES.map(({ Icon, title, text }) => (
              <article key={title} className="landing-feature">
                <span className="landing-feature__icon"><Icon size={20} aria-hidden="true" /></span>
                <h3>{title}</h3>
                <p>{text}</p>
              </article>
            ))}
          </div>
        </section>

        <section id="how" className="landing-section landing-section--band" aria-labelledby="how-title">
          <div className="landing-section__head">
            <span className="eyebrow">How it works</span>
            <h2 id="how-title" className="landing-section__title">Ready in a minute</h2>
          </div>
          <ol className="landing-steps">
            {STEPS.map(({ title, text }, index) => (
              <li key={title} className="landing-step">
                <span className="landing-step__number">{index + 1}</span>
                <h3>{title}</h3>
                <p>{text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section id="safety" className="landing-section" aria-labelledby="safety-title">
          <div className="landing-split">
            <div>
              <span className="eyebrow">Safety and privacy</span>
              <h2 id="safety-title" className="landing-section__title">Looked after, not tracked</h2>
              <p className="landing-section__text">
                Live location is visible only to the people in your trip, and only while you share it. Every update is checked by our server, so nobody can pretend to be someone else in the convoy.
              </p>
            </div>
            <ul className="landing-points">
              <li><EyeOff size={18} aria-hidden="true" /><div><strong>Ghost mode</strong><span>Stay in the convoy without revealing where you are.</span></div></li>
              <li><LifeBuoy size={18} aria-hidden="true" /><div><strong>One-press SOS</strong><span>Alerts your trip with your location, with time to cancel.</span></div></li>
              <li><Users size={18} aria-hidden="true" /><div><strong>Private trips</strong><span>Join by code only. Hosts can remove members at any time.</span></div></li>
            </ul>
          </div>
        </section>

        <section id="faq" className="landing-section landing-section--narrow" aria-labelledby="faq-title">
          <div className="landing-section__head">
            <span className="eyebrow">Questions</span>
            <h2 id="faq-title" className="landing-section__title">Good to know</h2>
          </div>
          <div className="landing-faq">
            {FAQ.map(([question, answer]) => (
              <details key={question} className="landing-faq__item">
                <summary>{question}</summary>
                <p>{answer}</p>
              </details>
            ))}
          </div>
        </section>

        <section className="landing-cta" aria-labelledby="cta-title">
          <h2 id="cta-title">Your next road trip starts here</h2>
          <p>Bring the plan, the people and the route together.</p>
          <div className="landing-hero__actions">
            <Link to="/signup" className="btn btn-primary btn-lg">Create a free account</Link>
            <Link to="/login" className="btn btn-secondary btn-lg">Sign in</Link>
          </div>
        </section>
      </main>

      <footer className="landing-footer">
        <span className="navbar-brand"><BrandMark size={24} />ConvoySync</span>
        <span>Smart group trip coordination · IT314 Software Engineering project</span>
      </footer>
    </div>
  );
};

export default Landing;
