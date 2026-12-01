import React, { createContext, useState, useEffect } from 'react';
import { getMe } from '../api/auth';
import { supabase } from '../utils/supabase';

export const AuthContext = createContext();

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  // Helper to sync Supabase token with local FastAPI backend
  const syncBackendUser = async (token) => {
    if (!token) {
      setUser(null);
      localStorage.removeItem('access_token');
      supabase?.realtime?.setAuth?.(null);
      return null;
    }
    localStorage.setItem('access_token', token);
    supabase?.realtime?.setAuth?.(token);
    try {
      const res = await getMe();
      setUser(res.data);
      return res.data;
    } catch (err) {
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
              await syncBackendUser(session.access_token);
            }
          } catch (e) {
            console.warn('Supabase session check failed', e);
          }

          // Listen for OAuth redirects, email confirmation logins, and token refreshes
          const { data } = supabase.auth.onAuthStateChange(async (event, session) => {
            if (session?.access_token) {
              await syncBackendUser(session.access_token);
            } else if (event === 'SIGNED_OUT') {
              setUser(null);
              localStorage.removeItem('access_token');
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
    if (data?.session?.access_token) await syncBackendUser(data.session.access_token);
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
    if (data?.session?.access_token) await syncBackendUser(data.session.access_token);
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
      setUser(null);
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
