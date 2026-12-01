import React, { createContext, useState, useEffect, useRef } from 'react';
import { isAuthRetryableFetchError } from '@supabase/supabase-js';
import { useQueryClient } from '@tanstack/react-query';
import { getMe } from '../api/auth';
import { supabase } from '../utils/supabase';
import { offlineTripCache } from '../utils/offlineTripCache';
import { createIdentityTransitionQueue, transitionPrivateIdentity } from '../utils/authIdentityTransition';
import { restoreOfflineUserAfterSessionFailure, restoreOfflineUserFromProfile } from '../utils/offlineAuthProfile';

export const AuthContext = createContext();

const ACTIVE_USER_STORAGE_KEY = 'convoysync:active-user-id';
const ACTIVE_SUPABASE_USER_KEY = 'convoysync:active-supabase-user-id';
const OFFLINE_AUTH_PROFILE_KEY = 'convoysync:offline-auth-profile';
const OFFLINE_READ_ONLY_KEY = 'convoysync:offline-read-only';
const PENDING_CACHE_OWNER_KEY = 'convoysync:pending-cache-owner';

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const queryClient = useQueryClient();
  const userRef = useRef(null);
  const transitionQueueRef = useRef(null);
  transitionQueueRef.current ??= createIdentityTransitionQueue();
  const logoutInProgressRef = useRef(false);
  const syncSequenceRef = useRef(0);
  const syncAbortControllerRef = useRef(null);

  const clearBackendCredentials = () => {
    localStorage.removeItem('access_token');
    supabase?.realtime?.setAuth?.(null);
  };

  const setAuthenticatedUser = (nextUser, isCurrent = () => true) =>
    transitionQueueRef.current(async () => {
      if (!isCurrent()) return false;
      const previousUserId = userRef.current?.id ?? localStorage.getItem(ACTIVE_USER_STORAGE_KEY);
      const nextUserId = nextUser?.id ?? null;

      try {
        const pendingOwner = localStorage.getItem(PENDING_CACHE_OWNER_KEY);
        if (pendingOwner != null) {
          await offlineTripCache.clearUser(pendingOwner);
          localStorage.removeItem(PENDING_CACHE_OWNER_KEY);
          if (!isCurrent() || nextUser?.__offlineProfile) return false;
        }

        const clearingOldAccount = previousUserId != null && String(previousUserId) !== String(nextUserId);
        if (clearingOldAccount) localStorage.setItem(PENDING_CACHE_OWNER_KEY, String(previousUserId));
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
        if (clearingOldAccount) localStorage.removeItem(PENDING_CACHE_OWNER_KEY);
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
    });

  const syncBackendUser = async (token, supabaseUserId) => {
    if (token && logoutInProgressRef.current) return null;
    const sequence = ++syncSequenceRef.current;
    syncAbortControllerRef.current?.abort();
    syncAbortControllerRef.current = null;

    if (!token) {
      clearBackendCredentials();
      try {
        await setAuthenticatedUser(null, () => sequence === syncSequenceRef.current);
      } finally {
        if (sequence === syncSequenceRef.current) localStorage.removeItem(ACTIVE_SUPABASE_USER_KEY);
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

    const controller = new AbortController();
    syncAbortControllerRef.current = controller;

    let response;
    try {
      response = await getMe({ signal: controller.signal, validationToken: token });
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
    localStorage.setItem('access_token', token);
    localStorage.removeItem(OFFLINE_READ_ONLY_KEY);
    supabase?.realtime?.setAuth?.(token);
    // Re-fetch any query data that may have been hydrated from an offline snapshot.
    await queryClient.invalidateQueries();
    return response.data;
  };

  useEffect(() => {
    let subscription = null;
    let mounted = true;

    const restoreCurrentSession = async () => {
      if (!supabase?.auth) return;
      const sequence = syncSequenceRef.current;
      const isCurrent = () => mounted && sequence === syncSequenceRef.current;
      try {
        const { data: { session }, error } = await supabase.auth.getSession();
        if (!isCurrent()) return;
        if (session?.access_token) {
          await syncBackendUser(session.access_token, session.user?.id);
          return;
        }

        if (isAuthRetryableFetchError(error)) {
          const offlineUser = restoreOfflineUserAfterSessionFailure({
            profile: JSON.parse(localStorage.getItem(OFFLINE_AUTH_PROFILE_KEY) || 'null'),
            activeSupabaseUserId: localStorage.getItem(ACTIVE_SUPABASE_USER_KEY),
            activeBackendUserId: localStorage.getItem(ACTIVE_USER_STORAGE_KEY),
            error,
            isOnline: navigator.onLine,
          });
          if (offlineUser) {
            clearBackendCredentials();
            localStorage.setItem(OFFLINE_READ_ONLY_KEY, 'true');
            await setAuthenticatedUser(offlineUser, isCurrent);
          }
          return;
        }

        // A missing or rejected session is authoritative. Do not reopen old snapshots.
        await syncBackendUser(null);
      } catch (error) {
        console.warn('Supabase session check failed:', error);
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
              await syncBackendUser(null);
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
    if (logoutInProgressRef.current) return;
    logoutInProgressRef.current = true;
    syncSequenceRef.current += 1;
    syncAbortControllerRef.current?.abort();
    clearBackendCredentials();
    localStorage.removeItem(OFFLINE_AUTH_PROFILE_KEY);
    localStorage.removeItem(ACTIVE_SUPABASE_USER_KEY);
    try {
      await setAuthenticatedUser(null);
    } finally {
      try {
        if (supabase?.auth) {
          const { error } = await supabase.auth.signOut({ scope: 'local' });
          // Supabase clears the local session for device-local sign-out even if revocation is offline.
          if (error && !isAuthRetryableFetchError(error)) console.warn('Supabase sign-out failed:', error);
        }
      } finally {
        logoutInProgressRef.current = false;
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
