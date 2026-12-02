import React, { createContext, useState, useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getMe } from '../api/auth';
import { supabase } from '../utils/supabase';
import {
  clearCachedUserProfile,
  handleAccountSwitchCleanup,
  normalizeUserIdentityKey,
  recoverOfflineUserProfile,
  saveCachedUserProfile,
} from '../utils/offlineCache';

export const AuthContext = createContext();

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const queryClient = useQueryClient();
  const lastUserKeyRef = useRef(null);

  const applyAuthenticatedUser = (nextUser) => {
    const { nextUserKey } = handleAccountSwitchCleanup({
      previousUserKey: lastUserKeyRef.current,
      nextUser,
      queryClient,
    });
    lastUserKeyRef.current = nextUserKey;
    setUser(nextUser);
    return nextUser;
  };

  // Helper to sync Supabase token with local FastAPI backend
  const syncBackendUser = async (token, sessionUser = null) => {
    if (!token) {
      localStorage.removeItem('access_token');
      supabase?.realtime?.setAuth?.(null);
      applyAuthenticatedUser(null);
      return null;
    }
    localStorage.setItem('access_token', token);
    supabase?.realtime?.setAuth?.(token);
    try {
      const res = await getMe();
      saveCachedUserProfile(res.data);
      return applyAuthenticatedUser(res.data);
    } catch (err) {
      const recovered = recoverOfflineUserProfile({
        sessionUser,
        error: err,
      });
      if (recovered) {
        return applyAuthenticatedUser(recovered);
      }
      if (err?.response?.status === 401 || err?.response?.status === 403) {
        clearCachedUserProfile();
        applyAuthenticatedUser(null);
      }
      console.error('Failed to sync backend user profile:', err);
      return null;
    }
  };

  useEffect(() => {
    let subscription = null;

    const initializeAuth = async () => {
      try {
        // 1. Try Supabase active session first
        if (supabase && supabase.auth) {
          try {
            const { data: { session } } = await supabase.auth.getSession();
            if (session?.access_token) {
              await syncBackendUser(session.access_token, session.user);
            }
          } catch (e) {
            console.warn('Supabase session check failed', e);
          }

          // Listen for OAuth redirects, email confirmation logins, and token refreshes
          const { data } = supabase.auth.onAuthStateChange(async (event, session) => {
            if (session?.access_token) {
              await syncBackendUser(session.access_token, session.user);
            } else if (event === 'SIGNED_OUT') {
              localStorage.removeItem('access_token');
              supabase?.realtime?.setAuth?.(null);
              applyAuthenticatedUser(null);
            }
          });
          subscription = data?.subscription;
        } else {
          console.error('Supabase Auth is not configured.');
        }
      } catch (err) {
        console.error('Auth initialization error:', err);
      } finally {
        setLoading(false);
      }
    };

    initializeAuth();

    return () => {
      if (subscription) {
        subscription.unsubscribe();
      }
    };
  }, []);

  // Standard Email + Password Login
  const login = async (email, password) => {
    if (!supabase?.auth) throw new Error('Supabase Auth is not configured.');
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
    if (data?.session?.access_token) await syncBackendUser(data.session.access_token, data.session.user);
    return data;
  };

  // Sign up with Email + Password (Supabase sends verification email if enabled)
  const signup = async (name, email, password) => {
    if (!supabase?.auth) throw new Error('Supabase Auth is not configured.');
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: { name: name.trim() },
        emailRedirectTo: `${window.location.origin}/login`,
      },
    });
    if (error) throw error;
    if (data?.session?.access_token) await syncBackendUser(data.session.access_token, data.session.user);
    return data;
  };

  // 1-Click Sign in with Google
  const loginWithGoogle = async () => {
    if (!supabase || !supabase.auth) {
      throw new Error('Supabase client not initialized');
    }
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${window.location.origin}/login`,
      },
    });
    if (error) throw error;
    return data;
  };

  // Send Password Reset Email
  const forgotPassword = async (email) => {
    if (!supabase || !supabase.auth) {
      throw new Error('Supabase client not initialized');
    }
    const { data, error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    if (error) throw error;
    return data;
  };

  // Update Password (used after user clicks reset link in email)
  const updatePassword = async (newPassword) => {
    if (!supabase || !supabase.auth) {
      throw new Error('Supabase client not initialized');
    }
    const { data, error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) throw error;
    return data;
  };

  // Logout
  const logout = async () => {
    try {
      if (supabase?.auth) await supabase.auth.signOut();
    } finally {
      localStorage.removeItem('access_token');
      supabase?.realtime?.setAuth?.(null);
      applyAuthenticatedUser(null);
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        login,
        signup,
        loginWithGoogle,
        forgotPassword,
        updatePassword,
        logout,
        isAuthenticated: user !== null,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};
