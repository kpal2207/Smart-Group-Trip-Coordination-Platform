import React, { useContext } from 'react';
import { Navigate, Outlet } from 'react-router-dom';
import { AuthContext } from '../context/AuthContext';
import { canViewAdminReports } from '../utils/adminAccess';

const ProtectedRoute = ({ adminOnly = false }) => {
  const { isAuthenticated, loading, user } = useContext(AuthContext);

  if (loading) {
    return <div className="loading-container"><div className="spinner"></div><p>Loading...</p></div>;
  }

  // Redirect to login if user is not authenticated
  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  if (adminOnly && !canViewAdminReports(user)) {
    return <Navigate to="/trips" replace />;
  }

  // Render child routes
  return <Outlet />;
};

export default ProtectedRoute;
