import React, { useContext, useEffect, useRef, useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { Compass, LayoutDashboard, LogOut, Map, PlusCircle, Shield, UserPlus } from 'lucide-react';
import { AuthContext } from '../context/AuthContext';
import { canViewAdminReports } from '../utils/adminAccess';
import NotificationCenter from './NotificationCenter';
import ThemeToggle from './ThemeToggle';
import BrandMark from './ui/BrandMark';
import LocationSharingIndicator from './LocationSharingIndicator';

export function initialsOf(name = '') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

function UserMenu({ user, onLogout }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const close = (event) => { if (!ref.current?.contains(event.target)) setOpen(false); };
    const onKey = (event) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', onKey); };
  }, [open]);

  return (
    <div className="user-menu" ref={ref}>
      <button type="button" className="user-menu__trigger" aria-haspopup="menu" aria-expanded={open}
        onClick={() => setOpen((value) => !value)}>
        <span className="avatar">{initialsOf(user?.name)}</span>
        <span className="navbar-user-name">{user?.name || 'Traveller'}</span>
      </button>
      {open && (
        <div className="user-menu__panel" role="menu">
          <div className="user-menu__identity">
            <strong>{user?.name}</strong>
            <span>{user?.email}</span>
          </div>
          <button type="button" role="menuitem" className="user-menu__item" onClick={onLogout}>
            <LogOut size={16} aria-hidden="true" /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}

const Navbar = () => {
  const { isAuthenticated, user, logout } = useContext(AuthContext);
  const navigate = useNavigate();

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  return (
    <>
      <header className="navbar">
        <nav className="navbar-container" aria-label="Main">
          <Link to={isAuthenticated ? '/home' : '/'} className="navbar-brand">
            <BrandMark />
            ConvoySync
          </Link>
          {isAuthenticated && (
            <div className="navbar-nav">
              <NavLink to="/home" className="navbar-link"><LayoutDashboard size={16} aria-hidden="true" />Dashboard</NavLink>
              <NavLink to="/trips" end className="navbar-link"><Map size={16} aria-hidden="true" />Trips</NavLink>
              {canViewAdminReports(user) && (
                <NavLink to="/admin" className="navbar-link"><Shield size={16} aria-hidden="true" />Admin</NavLink>
              )}
            </div>
          )}
          <div className="navbar-links">
            {isAuthenticated ? (
              <>
                <LocationSharingIndicator />
                <Link to="/trips/create" className="btn btn-primary btn-sm navbar-cta">
                  <PlusCircle size={16} aria-hidden="true" /><span>New trip</span>
                </Link>
                <ThemeToggle className="btn btn-ghost btn-sm btn-icon" />
                <NotificationCenter />
                <UserMenu user={user} onLogout={handleLogout} />
              </>
            ) : (
              <>
                <ThemeToggle className="btn btn-ghost btn-sm btn-icon" />
                <Link to="/login" className="btn btn-ghost btn-sm">Sign in</Link>
                <Link to="/signup" className="btn btn-primary btn-sm">Create account</Link>
              </>
            )}
          </div>
        </nav>
      </header>
      {isAuthenticated && (
        <nav className="bottom-nav" aria-label="Primary">
          <NavLink to="/home"><LayoutDashboard size={20} aria-hidden="true" />Home</NavLink>
          <NavLink to="/trips" end><Compass size={20} aria-hidden="true" />Trips</NavLink>
          <NavLink to="/trips/create"><PlusCircle size={20} aria-hidden="true" />New trip</NavLink>
          <NavLink to="/trips/join"><UserPlus size={20} aria-hidden="true" />Join</NavLink>
        </nav>
      )}
    </>
  );
};

export default Navbar;
