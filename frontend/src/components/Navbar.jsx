import React, { useContext } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { LogOut } from 'lucide-react';
import { AuthContext } from '../context/AuthContext';
import { canViewAdminReports } from '../utils/adminAccess';
import NotificationCenter from './NotificationCenter';
import ThemeToggle from './ThemeToggle';

const Navbar = () => {
  const { isAuthenticated, user, logout } = useContext(AuthContext);
  const navigate = useNavigate();

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  return (
    <nav className="navbar">
      <div className="navbar-container">
        <Link to={isAuthenticated ? '/home' : '/'} className="navbar-brand">
          TripManager
        </Link>
        <div className="navbar-links">
          <ThemeToggle showLabel />
          {isAuthenticated ? (
            <>
              <Link to="/trips" className="btn btn-text">My Trips</Link>
              {canViewAdminReports(user) && <Link to="/admin" className="btn btn-text">Admin</Link>}
              <NotificationCenter />
              <span className="navbar-user">Hello, {user?.name || 'User'}</span>
              <button
                onClick={handleLogout}
                className="btn btn-secondary btn-sm"
                style={{ display: 'inline-flex', alignItems: 'center' }}
              >
                <LogOut size={14} style={{ marginRight: '6px' }} />
                Logout
              </button>
            </>
          ) : (
            <>
              <Link to="/login" className="btn btn-text">Login</Link>
              <Link to="/signup" className="btn btn-primary btn-sm">Sign Up</Link>
            </>
          )}
        </div>
      </div>
    </nav>
  );
};

export default Navbar;
