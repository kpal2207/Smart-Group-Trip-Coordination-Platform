import React, { createContext, useState, useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getMe } from '../api/auth';
import { supabase } from '../utils/supabase';
import { offlineTripCache } from '../utils/offlineTripCache';

export const AuthContext = createContext();

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const queryClient = useQueryClient();
  const userRef = useRef(null);
  const ACTIVE_USER_STORAGE_KEY = 'convoysync:active-user-id';
  const ACTIVE_SUPABASE_USER_KEY = 'convoysync:active-supabase-user-id';
  const OFFLINE_AUTH_PROFILE_KEY = 'convoysync:offline-auth-profile';

  // Remove the previous account's persistent and in-memory data before
  // exposing another authenticated identity to the application.
  const setAuthenticatedUser = async (nextUser) => {
    const previousUserId = userRef.current?.id ?? localStorage.getItem(ACTIVE_USER_STORAGE_KEY);
    const nextUserId = nextUser?.id ?? null;
    if (previousUserId != null && String(previousUserId) !== String(nextUserId ?? '')) {
      try {
        await offlineTripCache.clearUser(previousUserId);
      } catch (error) {
        console.warn('Could not clear the previous account trip cache:', error);
      }
      queryClient.clear();
    }

    if (nextUserId == null) {
      localStorage.removeItem(ACTIVE_USER_STORAGE_KEY);
      localStorage.removeItem(OFFLINE_AUTH_PROFILE_KEY);
    } else {
      localStorage.setItem(ACTIVE_USER_STORAGE_KEY, String(nextUserId));
    }
    userRef.current = nextUser;
    setUser(nextUser);
  };

  // Helper to sync Supabase token with local FastAPI backend
  const syncBackendUser = async (token, supabaseUserId) => {
    if (!token) {
      await setAuthenticatedUser(null);
      localStorage.removeItem('access_token');
      supabase?.realtime?.setAuth?.(null);
      localStorage.removeItem(ACTIVE_SUPABASE_USER_KEY);
      return null;
    }
    localStorage.setItem('access_token', token);
    supabase?.realtime?.setAuth?.(token);

    const previousSupabaseUserId = localStorage.getItem(ACTIVE_SUPABASE_USER_KEY);
    if (previousSupabaseUserId && supabaseUserId && previousSupabaseUserId !== String(supabaseUserId)) {
      // A different Supabase identity must not inherit the previous account's cache.
      await setAuthenticatedUser(null);
    }
    if (supabaseUserId) localStorage.setItem(ACTIVE_SUPABASE_USER_KEY, String(supabaseUserId));

    try {
      const res = await getMe();
      await setAuthenticatedUser(res.data);
      if (supabaseUserId && res.data?.id != null) {
        // Store only the identity mapping needed to reopen this user's offline trip cache.
        // Admin privileges and personal profile fields are intentionally not persisted.
        localStorage.setItem(OFFLINE_AUTH_PROFILE_KEY, JSON.stringify({
          supabaseUserId: String(supabaseUserId),
          backendUserId: String(res.data.id),
        }));
      }
      return res.data;
    } catch (err) {
      console.error('Failed to sync backend user profile:', err);
      if ((!err?.response || err.response.status >= 500) && supabaseUserId) {
        try {
          const cachedProfile = JSON.parse(localStorage.getItem(OFFLINE_AUTH_PROFILE_KEY) || 'null');
          if (cachedProfile?.supabaseUserId === String(supabaseUserId) && cachedProfile.backendUserId) {
            // Offline identity is read-only and deliberately carries no is_admin flag.
            const offlineUser = { id: cachedProfile.backendUserId, __offlineProfile: true };
            await setAuthenticatedUser(offlineUser);
            return offlineUser;
          }
        } catch (cacheError) {
          console.warn('Could not restore the offline account identity:', cacheError);
        }
      }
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
              await syncBackendUser(session.access_token, session.user?.id);
            }
          } catch (e) {
            console.warn('Supabase session check failed', e);
          }

          // Listen for OAuth redirects, email confirmation logins, and token refreshes
          const { data } = supabase.auth.onAuthStateChange(async (event, session) => {
            if (session?.access_token) {
              await syncBackendUser(session.access_token, session.user?.id);
            } else if (event === 'SIGNED_OUT') {
              await setAuthenticatedUser(null);
              localStorage.removeItem('access_token');
              supabase?.realtime?.setAuth?.(null);
              localStorage.removeItem(ACTIVE_SUPABASE_USER_KEY);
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
    if (data?.session?.access_token) await syncBackendUser(data.session.access_token, data.user?.id);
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
    if (data?.session?.access_token) await syncBackendUser(data.session.access_token, data.user?.id);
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
      await setAuthenticatedUser(null);
      localStorage.removeItem(ACTIVE_SUPABASE_USER_KEY);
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
