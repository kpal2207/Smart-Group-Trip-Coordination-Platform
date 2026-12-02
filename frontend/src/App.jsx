import React, { lazy, Suspense } from 'react';
import { Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider } from './context/AuthContext';
import Navbar from './components/Navbar';
import Landing from './pages/Landing';
import Login from './pages/Login';
import Signup from './pages/Signup';
import ResetPassword from './pages/ResetPassword';
import Home from './pages/Home';
import ProtectedRoute from './components/ProtectedRoute';
import ServerWakeNotice from './components/ServerWakeNotice';
import MyTrips from './pages/MyTrips';
import CreateTrip from './pages/CreateTrip';
import JoinTrip from './pages/JoinTrip';
import './styles/trip.css';
import './styles/expense.css';

const TripDetails = lazy(() => import('./pages/TripDetails'));
const ExpenseDashboard = lazy(() => import('./pages/ExpenseDashboard'));
const AddExpense = lazy(() => import('./pages/AddExpense'));
const AdminDashboard = lazy(() => import('./pages/AdminDashboard'));

const pageLoading = (
  <div className="loading-container" role="status">
    <div className="spinner" />
    <p>Loading page…</p>
  </div>
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 2, // 2 minutes stale time
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

const App = () => {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <div className="app-layout">
          <ServerWakeNotice />
          <Routes>
            {/* Public Routes without Navbar */}
            <Route path="/" element={<Landing />} />
            <Route path="/login" element={<Login />} />
            <Route path="/signup" element={<Signup />} />
            <Route path="/reset-password" element={<ResetPassword />} />

            {/* Protected Routes (include Navbar here or via a layout component) */}
            <Route element={<ProtectedRoute adminOnly />}>
              <Route path="/admin" element={<><Navbar /><Suspense fallback={pageLoading}><AdminDashboard /></Suspense></>} />
            </Route>
            <Route element={<ProtectedRoute />}>
              <Route path="/home" element={
                <>
                  <Navbar />
                  <Home />
                </>
              } />
              <Route path="/trips" element={
                <>
                  <Navbar />
                  <MyTrips />
                </>
              } />
              <Route path="/trips/create" element={
                <>
                  <Navbar />
                  <CreateTrip />
                </>
              } />
              <Route path="/trips/join" element={
                <>
                  <Navbar />
                  <JoinTrip />
                </>
              } />
              <Route path="/trips/join/:tripCode" element={
                <>
                  <Navbar />
                  <JoinTrip />
                </>
              } />
              <Route path="/trips/:tripId" element={
                <>
                  <Navbar />
                  <Suspense fallback={pageLoading}><TripDetails /></Suspense>
                </>
              } />
              <Route path="/trips/:tripId/expenses" element={
                <>
                  <Navbar />
                  <Suspense fallback={pageLoading}><ExpenseDashboard /></Suspense>
                </>
              } />
              <Route path="/trips/:tripId/expenses/add" element={
                <>
                  <Navbar />
                  <Suspense fallback={pageLoading}><AddExpense /></Suspense>
                </>
              } />
            </Route>
          </Routes>
        </div>
      </AuthProvider>
    </QueryClientProvider>
  );
};

export default App;
