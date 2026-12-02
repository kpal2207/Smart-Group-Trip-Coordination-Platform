import { useContext, useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AuthContext } from '../context/AuthContext';
import {
  getActiveSosAlerts,
  resolveSosAlert,
  cancelSosAlert,
  acknowledgeSosAlert,
} from '../api/sos';
import { supabase } from '../utils/supabase';
import { SOS_REALTIME_EVENTS } from '../utils/sosSender';
import {
  getSosQueryKey,
  deduplicateSosAlerts,
  removeSosAlertById,
  upsertSosAlert,
  createSosRealtimeController,
} from '../utils/sosReceiver';

/**
 * Manages active SOS alerts for a trip using TanStack Query + Supabase Realtime
 * (Broadcast `sos-alerts:{tripId}` + Postgres Changes `public.sos_alerts`).
 *
 * Polling is intentionally disabled: initial fetch runs on mount, and updates
 * arrive via Realtime events and reconnection (`SUBSCRIBED`) refetches.
 */
export function useSosAlerts(tripId, { isTripEnded = false } = {}) {
  const { user } = useContext(AuthContext) || {};
  const userScopeId = user?.id ?? null;
  const queryClient = useQueryClient();
  const [isRealtimeConnected, setIsRealtimeConnected] = useState(false);
  const [actionError, setActionError] = useState('');
  const [resolvingId, setResolvingId] = useState(null);
  const [actionBusyId, setActionBusyId] = useState(null);

  const controllerRef = useRef(null);
  const channelRef = useRef(null);
  const realtimeConnectedRef = useRef(false);

  const queryKey = getSosQueryKey(tripId, userScopeId);

  const {
    data: activeAlerts = [],
    isLoading,
    error: fetchError,
    refetch,
  } = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      const res = await getActiveSosAlerts(tripId, { signal });
      return deduplicateSosAlerts(res.data);
    },
    enabled: Boolean(tripId && !isTripEnded),
    refetchInterval: false,
  });

  useEffect(() => {
    if (!tripId || isTripEnded || !supabase) {
      setIsRealtimeConnected(false);
      realtimeConnectedRef.current = false;
      channelRef.current = null;
      return undefined;
    }

    const controller = createSosRealtimeController({
      tripId,
      userId: userScopeId,
      supabaseClient: supabase,
      queryClient,
      fetchActiveSosApi: getActiveSosAlerts,
      onStatusChange: (connected) => {
        realtimeConnectedRef.current = connected;
        setIsRealtimeConnected(connected);
      },
      onChannelReady: (ch) => {
        channelRef.current = ch;
      },
      onError: (err) => {
        console.warn('Failed to reconcile active SOS alerts:', err);
      },
    });

    controllerRef.current = controller;
    controller.start();

    return () => {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
      controller.dispose();
    };
  }, [tripId, userScopeId, isTripEnded, queryClient]);

  const resolveMutation = useMutation({
    mutationFn: (sosId) => resolveSosAlert(tripId, sosId).then((res) => res.data),
    onMutate: (sosId) => {
      setActionError('');
      setResolvingId(sosId);
      setActionBusyId(sosId);
    },
    onSuccess: async (updated) => {
      queryClient.setQueryData(queryKey, (prev) => removeSosAlertById(prev, updated.id));
      await controllerRef.current?.publishEvent(SOS_REALTIME_EVENTS.RESOLVED, updated);
    },
    onError: (err) => {
      setActionError(err?.response?.data?.detail || 'Failed to resolve SOS alert.');
    },
    onSettled: () => {
      setResolvingId(null);
      setActionBusyId(null);
    },
  });

  const cancelMutation = useMutation({
    mutationFn: (sosId) => cancelSosAlert(tripId, sosId).then((res) => res.data),
    onMutate: (sosId) => {
      setActionError('');
      setActionBusyId(sosId);
    },
    onSuccess: async (updated) => {
      queryClient.setQueryData(queryKey, (prev) => removeSosAlertById(prev, updated.id));
      await controllerRef.current?.publishEvent(SOS_REALTIME_EVENTS.CANCELLED, updated);
    },
    onError: (err) => {
      setActionError(err?.response?.data?.detail || 'Failed to cancel SOS alert.');
    },
    onSettled: () => {
      setActionBusyId(null);
    },
  });

  const acknowledgeMutation = useMutation({
    mutationFn: (sosId) => acknowledgeSosAlert(tripId, sosId).then((res) => res.data),
    onMutate: (sosId) => {
      setActionError('');
      setActionBusyId(sosId);
    },
    onSuccess: async (updated) => {
      queryClient.setQueryData(queryKey, (prev) => upsertSosAlert(prev, updated));
      await controllerRef.current?.publishEvent(SOS_REALTIME_EVENTS.ACKNOWLEDGED, updated);
    },
    onError: (err) => {
      setActionError(err?.response?.data?.detail || 'Failed to acknowledge SOS alert.');
    },
    onSettled: () => {
      setActionBusyId(null);
    },
  });

  const recordCreatedAlert = (alert) => {
    if (!alert || alert.id == null) return;
    queryClient.setQueryData(queryKey, (prev) => upsertSosAlert(prev, alert));
  };

  return {
    activeAlerts,
    isLoading,
    fetchError,
    refetch,
    isRealtimeConnected,
    channelRef,
    realtimeConnectedRef,
    resolveAlert: (sosId) => resolveMutation.mutateAsync(sosId),
    cancelAlert: (sosId) => cancelMutation.mutateAsync(sosId),
    acknowledgeAlert: (sosId) => acknowledgeMutation.mutateAsync(sosId),
    recordCreatedAlert,
    resolvingId,
    actionBusyId,
    actionError,
    clearActionError: () => setActionError(''),
  };
}
