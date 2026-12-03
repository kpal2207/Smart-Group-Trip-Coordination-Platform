import React from 'react';
import { NavLink } from 'react-router-dom';
import { Bookmark, CalendarDays, Compass, Globe2, Luggage } from 'lucide-react';
import '../styles/travel.css';

const views = [
  ['/trips', 'My Trips', Luggage],
  ['/vacay', 'Vacay', CalendarDays],
  ['/atlas', 'Atlas', Globe2],
  ['/collections', 'Collections', Bookmark],
  ['/journey', 'Journey', Compass],
];

export default function TravelNav() {
  return <nav className="travel-nav" aria-label="Travel workspace">
    {views.map(([path, name, Icon]) => (
      <NavLink key={path} to={path} end><Icon size={18} aria-hidden="true" />{name}</NavLink>
    ))}
  </nav>;
}
