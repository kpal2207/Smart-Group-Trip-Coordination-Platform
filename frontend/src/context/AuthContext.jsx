import React, { createContext, useState, useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getMe } from '../api/auth';
import { supabase, supabaseAuthStorageKey } from '../utils/supabase';
import { offlineTripCache } from '../utils/offlineTripCache';
import { transitionPrivateIdentity } from '../utils/authIdentityTransition';
import { restoreOfflineUserFromProfile } from '../utils/offlineAuthProfile';
import {
  clearSupabaseAuthStorage,
  getStoredOfflineIdentity,
  isSupabaseCredentialsRejected,
  signOutAndClearSupabaseStorage,
} from '../utils/offlineSupabaseSession';

export const AuthContext = createContext();

const ACTIVE_USER_STORAGE_KEY = 'convoysync:active-user-id';
const ACTIVE_SUPABASE_USER_KEY = 'convoysync:active-supabase-user-id';
const OFFLINE_AUTH_PROFILE_KEY = 'convoysync:offline-auth-profile';
const OFFLINE_READ_ONLY_KEY = 'convoysync:offline-read-only';

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const queryClient = useQueryClient();
  const userRef = useRef(null);
  const syncSequenceRef = useRef(0);
  const syncAbortControllerRef = useRef(null);

  const clearBackendCredentials = () => {
    localStorage.removeItem('access_token');
    supabase?.realtime?.setAuth?.(null);
  };

  const setAuthenticatedUser = async (nextUser, isCurrent = () => true) => {
    const previousUserId = userRef.current?.id ?? localStorage.getItem(ACTIVE_USER_STORAGE_KEY);
    const nextUserId = nextUser?.id ?? null;

    try {
      await transitionPrivateIdentity({
        previousUserId,
        nextUserId,
        queryClient,
        cache: offlineTripCache,
        forceReset: Boolean(userRef.current?.__offlineProfile) !== Boolean(nextUser?.__offlineProfile),
        onIdentityCleared: () => {
          // Remove this before awaiting IndexedDB so old in-flight reads cannot write.
          localStorage.removeItem(ACTIVE_USER_STORAGE_KEY);
          userRef.current = null;
          setUser(null);
        },
      });
    } catch (error) {
      // Never expose a new account when previous-account cleanup failed.
      clearBackendCredentials();
      localStorage.removeItem(ACTIVE_USER_STORAGE_KEY);
      localStorage.removeItem(OFFLINE_AUTH_PROFILE_KEY);
      localStorage.removeItem(OFFLINE_READ_ONLY_KEY);
      userRef.current = null;
      setUser(null);
      throw error;
    }

    if (!isCurrent()) return false;

    if (nextUserId == null) {
      localStorage.removeItem(ACTIVE_USER_STORAGE_KEY);
      localStorage.removeItem(OFFLINE_AUTH_PROFILE_KEY);
      localStorage.removeItem(OFFLINE_READ_ONLY_KEY);
    } else {
      localStorage.setItem(ACTIVE_USER_STORAGE_KEY, String(nextUserId));
    }

    userRef.current = nextUser;
    setUser(nextUser);
    return true;
  };

  const syncBackendUser = async (token, supabaseUserId) => {
    const sequence = ++syncSequenceRef.current;
    syncAbortControllerRef.current?.abort();
    syncAbortControllerRef.current = null;

    if (!token) {
      clearBackendCredentials();
      try {
        await setAuthenticatedUser(null, () => sequence === syncSequenceRef.current);
      } finally {
        localStorage.removeItem(ACTIVE_SUPABASE_USER_KEY);
      }
      return null;
    }

    const normalizedSupabaseUserId = supabaseUserId == null ? null : String(supabaseUserId);
    const previousSupabaseUserId = localStorage.getItem(ACTIVE_SUPABASE_USER_KEY);
    const accountChanged = Boolean(
      previousSupabaseUserId &&
      normalizedSupabaseUserId &&
      previousSupabaseUserId !== normalizedSupabaseUserId
    );

    if (accountChanged) {
      clearBackendCredentials();
      try {
        const cleared = await setAuthenticatedUser(null, () => sequence === syncSequenceRef.current);
        if (!cleared || sequence !== syncSequenceRef.current) return null;
      } catch (error) {
        console.error('Account switch blocked because private cache cleanup failed:', error);
        return null;
      }
    }
    if (sequence !== syncSequenceRef.current) return null;

    if (normalizedSupabaseUserId) {
      localStorage.setItem(ACTIVE_SUPABASE_USER_KEY, normalizedSupabaseUserId);
    }

    // The offline guard is removed only while validating the current Supabase token.
    localStorage.removeItem(OFFLINE_READ_ONLY_KEY);
    localStorage.setItem('access_token', token);
    const controller = new AbortController();
    syncAbortControllerRef.current = controller;

    let response;
    try {
      response = await getMe({ signal: controller.signal });
    } catch (error) {
      if (sequence !== syncSequenceRef.current || controller.signal.aborted) return null;

      // A failed /auth/me must never leave a token that could authorize API calls.
      clearBackendCredentials();
      const transientFailure = !error?.response || error.response.status >= 500;

      // Only restore a previously verified mapping for this exact Supabase user,
      // and never reuse it during a Supabase account switch or on 401/403.
      if (!accountChanged && transientFailure && normalizedSupabaseUserId) {
        try {
          const cachedProfile = JSON.parse(localStorage.getItem(OFFLINE_AUTH_PROFILE_KEY) || 'null');
          const offlineUser = restoreOfflineUserFromProfile(cachedProfile, normalizedSupabaseUserId);
          if (offlineUser) {
            localStorage.setItem(OFFLINE_READ_ONLY_KEY, 'true');
            const installed = await setAuthenticatedUser(
              offlineUser,
              () => sequence === syncSequenceRef.current
            );
            return installed ? offlineUser : null;
          }
        } catch (cacheError) {
          console.error('Offline identity restoration failed closed:', cacheError);
          clearBackendCredentials();
          localStorage.removeItem(OFFLINE_READ_ONLY_KEY);
          await setAuthenticatedUser(null, () => sequence === syncSequenceRef.current).catch(() => {});
          return null;
        }
      }

      await setAuthenticatedUser(null, () => sequence === syncSequenceRef.current).catch((cleanupError) => {
        console.error('Could not clear auth state after backend validation failed:', cleanupError);
      });
      return null;
    } finally {
      if (syncAbortControllerRef.current === controller) {
        syncAbortControllerRef.current = null;
      }
    }

    if (sequence !== syncSequenceRef.current || response?.data?.id == null) {
      if (sequence === syncSequenceRef.current) {
        clearBackendCredentials();
        await setAuthenticatedUser(null, () => sequence === syncSequenceRef.current);
      }
      return null;
    }

    try {
      const installed = await setAuthenticatedUser(
        response.data,
        () => sequence === syncSequenceRef.current
      );
      if (!installed || sequence !== syncSequenceRef.current) return null;
    } catch (error) {
      console.error('Backend identity install failed; keeping the app unauthenticated:', error);
      clearBackendCredentials();
      return null;
    }

    if (normalizedSupabaseUserId) {
      localStorage.setItem(OFFLINE_AUTH_PROFILE_KEY, JSON.stringify({
        supabaseUserId: normalizedSupabaseUserId,
        backendUserId: String(response.data.id),
      }));
    }
    localStorage.removeItem(OFFLINE_READ_ONLY_KEY);
    supabase?.realtime?.setAuth?.(token);
    // Re-fetch any query data that may have been hydrated from an offline snapshot.
    await queryClient.invalidateQueries();
    return response.data;
  };

  useEffect(() => {
    let subscription = null;
    let mounted = true;

    const restoreOfflineIdentity = async (error) => {
      const isOnline = typeof navigator === 'undefined' || navigator.onLine;
      const storedIdentity = getStoredOfflineIdentity({
        storage: localStorage,
        storageKey: supabaseAuthStorageKey,
        profileKey: OFFLINE_AUTH_PROFILE_KEY,
        error,
        isOnline,
      });

      if (storedIdentity && mounted) {
        // The stored Supabase session only establishes which cached account is
        // being viewed. It never supplies backend credentials or write access.
        clearBackendCredentials();
        localStorage.setItem(ACTIVE_SUPABASE_USER_KEY, storedIdentity.supabaseUserId);
        localStorage.setItem(OFFLINE_READ_ONLY_KEY, 'true');
        const installed = await setAuthenticatedUser(storedIdentity.user, () => mounted);
        return installed ? storedIdentity.user : null;
      }

      // A rejected refresh/session is not an offline case. Remove its mapping
      // and persisted Supabase credentials so it cannot be restored later.
      if (isSupabaseCredentialsRejected(error)) {
        clearBackendCredentials();
        try {
          await clearSupabaseAuthStorage(localStorage, supabaseAuthStorageKey);
        } catch (cleanupError) {
          console.warn('Could not clear rejected Supabase session storage:', cleanupError);
        }
        localStorage.removeItem(ACTIVE_SUPABASE_USER_KEY);
        localStorage.removeItem(OFFLINE_AUTH_PROFILE_KEY);
        localStorage.removeItem(OFFLINE_READ_ONLY_KEY);
        await setAuthenticatedUser(null, () => mounted).catch((cleanupError) => {
          console.warn('Could not clear rejected backend identity:', cleanupError);
        });
      }
      return null;
    };

    const restoreCurrentSession = async () => {
      if (!supabase?.auth) return;
      let session = null;
      let sessionError = null;
      try {
        const result = await supabase.auth.getSession();
        session = result?.data?.session ?? null;
        sessionError = result?.error ?? null;
      } catch (error) {
        sessionError = error;
      }

      if (!mounted) return;
      if (session?.access_token) {
        await syncBackendUser(session.access_token, session.user?.id);
        return;
      }

      // getSession may fail before /auth/me when an expired refresh token cannot
      // be refreshed offline. Only a matching persisted Supabase account plus
      // the last verified mapping can restore the app, and only read-only.
      const isBrowserOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      if (sessionError || (!session && isBrowserOffline)) {
        await restoreOfflineIdentity(sessionError);
      }
    };

    const handleOnline = () => {
      // A recovered network must establish backend auth again before writes are allowed.
      void restoreCurrentSession();
    };

    const initializeAuth = async () => {
      try {
        if (supabase?.auth) {
          await restoreCurrentSession();
          if (!mounted) return;
          const { data } = supabase.auth.onAuthStateChange(async (event, session) => {
            if (session?.access_token) {
              await syncBackendUser(session.access_token, session.user?.id);
            } else if (event === 'SIGNED_OUT') {
              syncSequenceRef.current += 1;
              syncAbortControllerRef.current?.abort();
              clearBackendCredentials();
              await setAuthenticatedUser(null);
              localStorage.removeItem(ACTIVE_SUPABASE_USER_KEY);
            }
          });
          subscription = data?.subscription;
          window.addEventListener('online', handleOnline);
        } else {
          console.error('Supabase Auth is not configured.');
        }
      } catch (error) {
        console.error('Auth initialization error:', error);
      } finally {
        if (mounted) setLoading(false);
      }
    };

    void initializeAuth();
    return () => {
      mounted = false;
      window.removeEventListener('online', handleOnline);
      subscription?.unsubscribe();
      syncAbortControllerRef.current?.abort();
    };
  }, []);

  const login = async (email, password) => {
    if (!supabase?.auth) throw new Error('Supabase Auth is not configured.');
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
    if (data?.session?.access_token) {
      await syncBackendUser(data.session.access_token, data.user?.id);
    }
    return data;
  };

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
    if (data?.session?.access_token) {
      await syncBackendUser(data.session.access_token, data.user?.id);
    }
    return data;
  };

  const loginWithGoogle = async () => {
    if (!supabase?.auth) throw new Error('Supabase client not initialized');
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}/login` },
    });
    if (error) throw error;
    return data;
  };

  const forgotPassword = async (email) => {
    if (!supabase?.auth) throw new Error('Supabase client not initialized');
    const { data, error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    if (error) throw error;
    return data;
  };

  const updatePassword = async (newPassword) => {
    if (!supabase?.auth) throw new Error('Supabase client not initialized');
    const { data, error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) throw error;
    return data;
  };

  const logout = async () => {
    syncSequenceRef.current += 1;
    syncAbortControllerRef.current?.abort();
    clearBackendCredentials();
    try {
      await signOutAndClearSupabaseStorage({
        auth: supabase?.auth,
        storage: localStorage,
        storageKey: supabaseAuthStorageKey,
        onError: (error) => console.warn('Supabase local sign-out could not be confirmed:', error),
      });
    } finally {
      // Explicit logout invalidates the offline mapping as well as the local
      // Supabase session, so a reload cannot silently restore this account.
      localStorage.removeItem(ACTIVE_SUPABASE_USER_KEY);
      localStorage.removeItem(OFFLINE_AUTH_PROFILE_KEY);
      localStorage.removeItem(OFFLINE_READ_ONLY_KEY);
      try {
        await setAuthenticatedUser(null);
      } finally {
        clearBackendCredentials();
        localStorage.removeItem(ACTIVE_SUPABASE_USER_KEY);
      }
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
