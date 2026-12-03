import React, { lazy } from 'react';
import { Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider } from './context/AuthContext';
import { LocationSharingProvider } from './context/LocationSharingContext';
import Landing from './pages/Landing';
import Login from './pages/Login';
import Signup from './pages/Signup';
import ResetPassword from './pages/ResetPassword';
import ProtectedRoute from './components/ProtectedRoute';
import ServerWakeNotice from './components/ServerWakeNotice';
import AppShell from './components/AppShell';
import { FeedbackProvider } from './components/ui/FeedbackProvider';
import Home from './pages/Home';
import MyTrips from './pages/MyTrips';
import './styles/trip.css';
import './styles/expense.css';

// Route-level code splitting: heavy or less-visited screens load on demand.
const CreateTrip = lazy(() => import('./pages/CreateTrip'));
const JoinTrip = lazy(() => import('./pages/JoinTrip'));
const TravelWorkspace = lazy(() => import('./pages/TravelWorkspace'));
const TripDetails = lazy(() => import('./pages/TripDetails'));
const ExpenseDashboard = lazy(() => import('./pages/ExpenseDashboard'));
const AddExpense = lazy(() => import('./pages/AddExpense'));
const AdminDashboard = lazy(() => import('./pages/AdminDashboard'));
const NotFound = lazy(() => import('./pages/NotFound'));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 2,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

const App = () => (
  <QueryClientProvider client={queryClient}>
    <AuthProvider>
      <LocationSharingProvider>
      <FeedbackProvider>
      <div className="app-layout">
        <ServerWakeNotice />
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/login" element={<Login />} />
          <Route path="/signup" element={<Signup />} />
          <Route path="/reset-password" element={<ResetPassword />} />

          <Route element={<ProtectedRoute />}>
            <Route element={<AppShell />}>
              <Route path="/home" element={<Home />} />
              <Route path="/trips" element={<MyTrips />} />
              {['vacay', 'atlas', 'collections', 'journey'].map((view) => (
                <Route key={view} path={`/${view}`} element={<TravelWorkspace key={view} view={view} />} />
              ))}
              <Route path="/trips/create" element={<CreateTrip />} />
              <Route path="/trips/join" element={<JoinTrip />} />
              <Route path="/trips/join/:tripCode" element={<JoinTrip />} />
              <Route path="/trips/:tripId" element={<TripDetails />} />
              <Route path="/trips/:tripId/expenses" element={<ExpenseDashboard />} />
              <Route path="/trips/:tripId/expenses/add" element={<AddExpense />} />
              <Route path="*" element={<NotFound />} />
            </Route>
          </Route>
          <Route element={<ProtectedRoute adminOnly />}>
            <Route element={<AppShell />}>
              <Route path="/admin" element={<AdminDashboard />} />
            </Route>
          </Route>
        </Routes>
      </div>
      </FeedbackProvider>
      </LocationSharingProvider>
    </AuthProvider>
  </QueryClientProvider>
);

export default App;
