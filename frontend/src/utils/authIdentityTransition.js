export function createIdentityTransitionQueue() {
  let pending = Promise.resolve();
  return (transition) => {
    const result = pending.then(transition);
    pending = result.catch(() => {});
    return result;
  };
}

export async function transitionPrivateIdentity({
  previousUserId,
  nextUserId,
  queryClient,
  cache,
  onIdentityCleared = () => {},
  forceReset = false,
}) {
  const previous = previousUserId == null ? null : String(previousUserId);
  const next = nextUserId == null ? null : String(nextUserId);
  if (previous === next && !forceReset) return false;

  // Hide the old identity before any asynchronous cleanup starts. This also
  // prevents late query completions from treating that account as current.
  onIdentityCleared();

  let cancellationError = null;
  try {
    await queryClient.cancelQueries();
  } catch (error) {
    cancellationError = error;
  } finally {
    queryClient.clear();
  }
  if (cancellationError) throw cancellationError;

  // Keep the same user's persistent offline snapshots when only the auth
  // trust mode changes (online <-> offline read-only).
  // On a real account switch/logout, deletion errors must propagate.
  if (previous !== null && previous !== next) await cache.clearUser(previous);
  return true;
}
