export function tripQueryKey(tripId, userId) {
  return ['trip', tripId, userId];
}

export function subscribeToTripRealtime({ supabase, tripId, userId, queryClient, onStatus }) {
  if (!supabase || !tripId || userId == null) return () => {};

  const queryKey = tripQueryKey(tripId, userId);
  const refreshTrip = () => queryClient.invalidateQueries({ queryKey });

  const channel = supabase
    .channel(`trip-lifecycle:${tripId}`)
    .on('broadcast', { event: 'trip_ended' }, refreshTrip)
    .on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'trips', filter: `id=eq.${tripId}` },
      refreshTrip
    )
    .subscribe((status) => {
      // Fetch an authoritative row after every successful (re)subscription.
      if (status === 'SUBSCRIBED') refreshTrip();
      onStatus?.(status);
    });

  const cleanup = () => {
    void supabase.removeChannel(channel);
  };
  cleanup.channel = channel;
  return cleanup;
}
