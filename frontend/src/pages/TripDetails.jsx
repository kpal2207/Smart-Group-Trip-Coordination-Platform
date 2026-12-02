import React, { useState, useContext, useEffect, useMemo, useRef } from 'react';
import DestinationArt from '../components/ui/DestinationArt';
import { useFeedback } from '../components/ui/FeedbackProvider';
import { initialsOf } from '../components/Navbar';
import { formatTripDates, phaseLabel, tripPhase } from '../utils/tripTiming';
import { useParams, useSearchParams, Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { QRCodeSVG } from 'qrcode.react';
import {
  MapPin,
  CalendarDays,
  Ticket,
  ListChecks,
  MessagesSquare,
  FileText,
  BookOpen,
  DollarSign,
  ArrowLeft,
  Copy,
  Check,
  Share2,
  LayoutDashboard,
  Users,
  Navigation,
  Crown,
  UserMinus,
  Flag,
  Wallet,
} from 'lucide-react';
import {
  getTripDetails,
  getTripRsvpSummary,
  getTripMembers,
  getTripRoute,
  removeTripMember,
  transferTripHost,
  updateTripMeetingPoint,
  endTrip,
} from '../api/trip';
import { getConvoyLocations } from '../api/telemetry';
import { getNextStop, nextStopQueryKey } from '../api/itinerary';
import { bookingsQueryKey } from '../api/bookings';
import { offlineTripCache } from '../utils/offlineTripCache';
import { ACTIVE_USER_STORAGE_KEY, offlineSnapshotQueryOptions, loadTripDetailsSnapshot } from '../utils/offlineTripQueries';
import { subscribeToTripRealtime } from '../utils/tripRealtime';
import { AuthContext } from '../context/AuthContext';
import { supabase } from '../utils/supabase';
import { validateMeetingPointInput } from '../utils/tripOverview';
import ConvoyTracker from '../components/ConvoyTracker';
import TripGlanceCard from '../components/TripGlanceCard';
import TripRsvpPanel from '../components/TripRsvpPanel';
import SmartStopsPanel from '../components/SmartStopsPanel';
import MeetingPointPicker from '../components/MeetingPointPicker';
import TripPlanWorkspace from '../components/TripPlanWorkspace';
import TripMeetingPoint from '../components/TripMeetingPoint';
import TripRecordsPanel from '../components/TripRecordsPanel';
import TripListsPanel from '../components/TripListsPanel';
import TripCollaborationPanel from '../components/TripCollaborationPanel';
import TripFilesPanel from '../components/TripFilesPanel';
import TripCostsPanel from '../components/TripCostsPanel';
import TripJournalPanel from '../components/TripJournalPanel';
import {
  buildRouteRenderState,
  buildSimulatedTimeoutRouteResponse,
  resolveRouteOrigin,
  resolveTripDestination,
} from '../utils/tripRouteUtils';

const getRequestError = (error) => error?.response?.data?.detail || error?.message || 'Something went wrong. Please try again.';

const TRIP_TABS = [
  { id: 'plan', label: 'Plan', Icon: CalendarDays },
  { id: 'convoy', label: 'Live Convoy', Icon: Navigation },
  { id: 'overview', label: 'Overview', Icon: LayoutDashboard },
  { id: 'rsvp', label: 'RSVP & Members', Icon: Users },
  { id: 'bookings', label: 'Bookings', Icon: Ticket },
  { id: 'expenses', label: 'Expenses', Icon: Wallet },
  { id: 'files', label: 'Files', Icon: FileText },
  { id: 'lists', label: 'Lists', Icon: ListChecks },
  { id: 'collaboration', label: 'Collaboration', Icon: MessagesSquare },
  { id: 'journal', label: 'Journal', Icon: BookOpen },
];

const TripDetails = () => {
  const { tripId } = useParams();
  const { confirm } = useFeedback();
  const { user } = useContext(AuthContext);
  const queryClient = useQueryClient();

  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab');
  const onlineTab = TRIP_TABS.some(({ id }) => id === requestedTab) ? requestedTab : 'plan';
  const setActiveTab = (id) => setSearchParams((params) => {
    const next = new URLSearchParams(params);
    next.set('tab', id);
    return next;
  });
  const [copyCodeSuccess, setCopyCodeSuccess] = useState(false);
  const [copyLinkSuccess, setCopyLinkSuccess] = useState(false);
  const [liveConvoyMembers, setLiveConvoyMembers] = useState(null);
  const [selectedNewHostId, setSelectedNewHostId] = useState('');
  const [memberActionError, setMemberActionError] = useState('');
  const [memberActionNotice, setMemberActionNotice] = useState('');
  const [simulateRouteTimeout, setSimulateRouteTimeout] = useState(false);
  const [routeClock, setRouteClock] = useState(() => Date.now());
  const [showMeetingPicker, setShowMeetingPicker] = useState(false);
  const [meetingName, setMeetingName] = useState('');
  const [meetingLat, setMeetingLat] = useState('');
  const [meetingLng, setMeetingLng] = useState('');
  const [meetingActionError, setMeetingActionError] = useState('');
  const [meetingActionNotice, setMeetingActionNotice] = useState('');
  const [tripActionError, setTripActionError] = useState('');
  const [tripActionNotice, setTripActionNotice] = useState('');
  const [isOnline, setIsOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      if (tripId && user?.id != null) {
        queryClient.invalidateQueries({ queryKey: ['trip', tripId, user.id] });
        queryClient.invalidateQueries({ queryKey: ['myTrips', user.id] });
      }
    };
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [queryClient, tripId, user?.id]);

  useEffect(() => {
    setShowMeetingPicker(false);
    setSimulateRouteTimeout(false);
    setLiveConvoyMembers(null);
    setTripActionError('');
    setTripActionNotice('');
  }, [tripId]);

  const { data: trip, isLoading, error } = useQuery({
    ...offlineSnapshotQueryOptions,
    queryKey: ['trip', tripId, user?.id],
    enabled: Boolean(tripId && user?.id),
    queryFn: ({ signal }) => loadTripDetailsSnapshot({
      user,
      tripId,
      fetchTrip: getTripDetails,
      cache: offlineTripCache,
      getActiveUserId: () => localStorage.getItem(ACTIVE_USER_STORAGE_KEY),
      signal,
      isOnline,
    }),
    // Server-published lifecycle signals are primary (and every re-subscribe
    // refetches); this slow poll only bounds staleness if Realtime is down.
    refetchInterval: (query) =>
      isOnline && !user?.__offlineProfile && !query.state.data?.__offlineSnapshot && query.state.data?.trip_status !== 'ended' ? 60_000 : false,
    refetchOnReconnect: true,
  });
  const isOfflineSnapshot = Boolean(trip?.__offlineSnapshot);
  const isOfflineReadOnly = Boolean(user?.__offlineProfile || !isOnline || isOfflineSnapshot);

  const offlineTabs = TRIP_TABS.filter(({ id }) => id === 'overview' || id === 'plan');
  const activeTab = isOfflineReadOnly && !offlineTabs.some(({ id }) => id === onlineTab) ? 'overview' : onlineTab;
  const visibleTabs = isOfflineReadOnly ? offlineTabs : TRIP_TABS;

  useEffect(() => {
    if (activeTab !== 'convoy' && activeTab !== 'overview' && activeTab !== 'plan') return undefined;
    setRouteClock(Date.now());
    const timer = setInterval(() => setRouteClock(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [activeTab]);

  const handleTabKey = (event, index) => {
    const last = visibleTabs.length - 1;
    const nextByKey = { ArrowRight: (index + 1) % visibleTabs.length, ArrowLeft: (index + last) % visibleTabs.length, Home: 0, End: last };
    if (!Object.hasOwn(nextByKey, event.key)) return;
    event.preventDefault();
    const nextTab = visibleTabs[nextByKey[event.key]].id;
    event.currentTarget.ownerDocument.getElementById(`trip-tab-${nextTab}`)?.focus();
    setActiveTab(nextTab);
  };

  useEffect(() => {
    if (!tripId || !user?.id || !supabase || isOfflineReadOnly) return undefined;
    // The server announces the end of the trip (and other changes) to every member.
    return subscribeToTripRealtime({ supabase, tripId, userId: user.id, queryClient });
  }, [tripId, user?.id, queryClient, isOnline, isOfflineReadOnly]);

  useEffect(() => {
    if (!trip) return;
    setMeetingName(trip.meeting_point_name || '');
    setMeetingLat(trip.meeting_point_lat != null ? String(trip.meeting_point_lat) : '');
    setMeetingLng(trip.meeting_point_lng != null ? String(trip.meeting_point_lng) : '');
  }, [trip?.id, trip?.meeting_point_name, trip?.meeting_point_lat, trip?.meeting_point_lng]);

  const meetingPointMutation = useMutation({
    mutationFn: (payload) => updateTripMeetingPoint(trip.id, payload),
    onSuccess: async () => {
      setMeetingActionError('');
      setMeetingActionNotice('Meeting point updated and members notified.');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['trip', tripId, user?.id] }),
        queryClient.invalidateQueries({ queryKey: ['tripRoute', trip.id] }),
        queryClient.invalidateQueries({ queryKey: nextStopQueryKey(trip.id, user?.id) }),
      ]);
    },
    onError: (e) => {
      setMeetingActionNotice('');
      setMeetingActionError(getRequestError(e));
    },
  });

  const endTripMutation = useMutation({
    mutationFn: () => endTrip(trip.id),
    onSuccess: async () => {
      setTripActionError('');
      setTripActionNotice('Trip marked as ended. Live GPS pings are now stopped.');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['trip', tripId, user?.id] }),
        queryClient.invalidateQueries({ queryKey: ['myTrips', user?.id] }),
      ]);
    },
    onError: (e) => {
      setTripActionNotice('');
      setTripActionError(getRequestError(e));
    },
  });

  const handleSaveMeetingPoint = (e) => {
    e.preventDefault();
    setMeetingActionError('');
    setMeetingActionNotice('');
    const result = validateMeetingPointInput(meetingName, meetingLat, meetingLng);
    if (!result.valid) {
      setMeetingActionError(result.error);
      return;
    }
    meetingPointMutation.mutate(result.payload);
  };

  const handleSelectStop = (stop) => {
    setMeetingActionError('');
    setMeetingActionNotice('');
    meetingPointMutation.mutate({
      meeting_point_name: stop.name,
      meeting_point_lat: stop.latitude,
      meeting_point_lng: stop.longitude,
    });
  };

  const handleEndTrip = async () => {
    if (await confirm({
      title: 'End this trip for everyone?',
      body: 'Live GPS sharing stops for all members and the trip becomes read-only. This can’t be undone.',
      confirmLabel: 'End trip',
      tone: 'danger',
    })) {
      endTripMutation.mutate();
    }
  };

  const membersQuery = useQuery({
    queryKey: ['trip-members', tripId, user?.id],
    queryFn: ({ signal }) => getTripMembers(tripId, { signal }).then((res) => res.data),
    enabled: Boolean(trip?.id && !isOfflineReadOnly),
  });
  const transferMutation = useMutation({
    mutationFn: (newHostId) => transferTripHost(trip.id, newHostId),
    onSuccess: async (_response, newHostId) => {
      const target = (membersQuery.data || []).find((m) => Number(m.user_id) === Number(newHostId));
      setMemberActionError(''); setMemberActionNotice(`Host ownership transferred${target?.name ? ` to ${target.name}` : ''}.`); setSelectedNewHostId('');
      await Promise.all([queryClient.invalidateQueries({ queryKey: ['trip', tripId, user?.id] }), queryClient.invalidateQueries({ queryKey: ['trip-members', tripId, user?.id] }), queryClient.invalidateQueries({ queryKey: ['myTrips', user?.id] })]);
    }, onError: (e) => { setMemberActionNotice(''); setMemberActionError(getRequestError(e)); },
  });
  const removeMutation = useMutation({
    mutationFn: (memberId) => removeTripMember(trip.id, memberId),
    onSuccess: async (_response, memberId) => {
      const target = (membersQuery.data || []).find((m) => Number(m.user_id) === Number(memberId));
      setMemberActionError(''); setMemberActionNotice(`${target?.name || 'Member'} was removed from the trip.`);
      await Promise.all([queryClient.invalidateQueries({ queryKey: ['trip-members', tripId, user?.id] }), queryClient.invalidateQueries({ queryKey: ['trip', tripId, user?.id] }), queryClient.invalidateQueries({ queryKey: ['myTrips', user?.id] })]);
    }, onError: (e) => { setMemberActionNotice(''); setMemberActionError(getRequestError(e)); },
  });

  const {
    data: rsvpSummary,
    isLoading: isRsvpLoading,
  } = useQuery({
    queryKey: ['tripRsvpSummary', tripId, user?.id],
    queryFn: ({ signal }) => getTripRsvpSummary(tripId, { signal }).then((res) => res.data),
    enabled: Boolean(tripId && trip && !isOfflineReadOnly),
  });

  const { data: fetchedConvoyMembers = [] } = useQuery({
    queryKey: ['convoyLocations', tripId, user?.id],
    queryFn: ({ signal }) => getConvoyLocations(tripId, { signal }).then((res) => res.data || []),
    enabled: Boolean(tripId && trip && !isOfflineReadOnly),
    refetchInterval: activeTab === 'overview' || activeTab === 'plan' || (activeTab === 'convoy' && !liveConvoyMembers) ? 30_000 : false,
  });

  const convoyMembers = liveConvoyMembers || fetchedConvoyMembers;

  const routeDestination = useMemo(() => resolveTripDestination(trip), [trip]);
  const { data: nextStop } = useQuery({
    queryKey: nextStopQueryKey(trip?.id, user?.id),
    queryFn: ({ signal }) => getNextStop(trip.id, { signal }).then((res) => res.data),
    enabled: Boolean(trip?.id && !isOfflineReadOnly && activeTab === 'convoy'),
    staleTime: 0,
    refetchInterval: 60_000, // itinerary change signals refresh it sooner
  });
  const refreshPlanMeetingPoint = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: ['trip', tripId, user?.id] }),
    queryClient.invalidateQueries({ queryKey: nextStopQueryKey(trip?.id, user?.id) }),
    queryClient.invalidateQueries({ queryKey: bookingsQueryKey(trip?.id, user?.id) }),
  ]);

  const originResult = useMemo(
    () =>
      resolveRouteOrigin(convoyMembers, {
        currentUserId: user?.id,
        now: routeClock,
      }),
    [convoyMembers, user?.id, routeClock]
  );

  const originCoord = originResult.origin;
  const ownStopSearchOrigin = originCoord?.sourceType === 'current_user' ? originCoord : null;
  const isDevSimulateTimeout = Boolean(import.meta.env.DEV && simulateRouteTimeout);

  const originBucketKey = originCoord
    ? `${originCoord.latitude.toFixed(3)},${originCoord.longitude.toFixed(3)}`
    : null;
  const destinationKey = routeDestination
    ? `${routeDestination.latitude.toFixed(5)},${routeDestination.longitude.toFixed(5)}`
    : null;

  const latestOriginRef = useRef(originCoord);
  latestOriginRef.current = originCoord;

  const routeQuery = useQuery({
    queryKey: ['tripRoute', trip?.id, user?.id, originBucketKey, destinationKey],
    queryFn: ({ signal }) => {
      const activeOrigin = latestOriginRef.current;
      return getTripRoute(
        trip.id,
        { latitude: activeOrigin.latitude, longitude: activeOrigin.longitude },
        { latitude: routeDestination.latitude, longitude: routeDestination.longitude },
        { signal }
      ).then((res) => res.data);
    },
    enabled: Boolean(
      trip?.id &&
        activeTab === 'convoy' &&
        originCoord &&
        routeDestination &&
        !isDevSimulateTimeout &&
        !isOfflineReadOnly
    ),
    staleTime: 30_000,
    retry: false,
  });

  const effectiveRouteResponse = useMemo(() => {
    if (isDevSimulateTimeout) {
      return buildSimulatedTimeoutRouteResponse(originCoord, routeDestination);
    }
    return routeQuery.data ?? null;
  }, [isDevSimulateTimeout, originCoord, routeDestination, routeQuery.data]);

  const routeRenderState = useMemo(
    () =>
      buildRouteRenderState(effectiveRouteResponse, {
        hasDestination: Boolean(routeDestination),
        hasOrigin: Boolean(originCoord),
        originMessage: originResult.message,
        isLoading: !isDevSimulateTimeout && routeQuery.isLoading,
        error: !isDevSimulateTimeout ? routeQuery.error : null,
        isSimulatedTimeout: isDevSimulateTimeout,
      }),
    [
      effectiveRouteResponse,
      routeDestination,
      originCoord,
      originResult.message,
      isDevSimulateTimeout,
      routeQuery.isLoading,
      routeQuery.error,
    ]
  );

  const handleToggleSimulateTimeout = useMemo(
    () =>
      import.meta.env.DEV
        ? () => setSimulateRouteTimeout((prev) => !prev)
        : undefined,
    []
  );

  const handleRsvpUpdated = async () => {
    await queryClient.invalidateQueries({ queryKey: ['tripRsvpSummary', tripId, user?.id] });
    await queryClient.invalidateQueries({ queryKey: ['trip', tripId, user?.id] });
  };

  const errorMsg = error?.response?.status === 404
    ? 'Trip not found or you are not a member.'
    : error?.response?.data?.detail || error?.message;

  const handleCopyCode = async () => {
    if (!trip?.trip_code) return;
    try {
      await navigator.clipboard.writeText(trip.trip_code);
      setCopyCodeSuccess(true);
      setTimeout(() => setCopyCodeSuccess(false), 2500);
    } catch {
      setCopyCodeSuccess(false);
    }
  };

  const shareableUrl = trip ? `${window.location.origin}/trips/join/${trip.trip_code}` : '';

  const handleCopyLink = async () => {
    if (!shareableUrl) return;
    try {
      await navigator.clipboard.writeText(shareableUrl);
      setCopyLinkSuccess(true);
      setTimeout(() => setCopyLinkSuccess(false), 2500);
    } catch {
      setCopyLinkSuccess(false);
    }
  };

  const handleTransferHost = async (event) => {
    event.preventDefault();
    if (!selectedNewHostId || transferMutation.isPending) return;
    const target = (membersQuery.data || []).find((m) => Number(m.user_id) === Number(selectedNewHostId));
    if (!(await confirm({
      title: `Make ${target?.name || 'this member'} the host?`,
      body: 'They will manage the plan, members and trip settings. You will become a regular member.',
      confirmLabel: 'Transfer host',
    }))) return;
    setMemberActionError(''); setMemberActionNotice(''); transferMutation.mutate(Number(selectedNewHostId));
  };
  const handleRemoveMember = async (member) => {
    if (removeMutation.isPending) return;
    if (!(await confirm({
      title: `Remove ${member.name || 'this member'} from the trip?`,
      body: 'They immediately lose access to the plan, chat, files and live convoy. You can invite them again later.',
      confirmLabel: 'Remove member',
      tone: 'danger',
    }))) return;
    setMemberActionError(''); setMemberActionNotice(''); removeMutation.mutate(Number(member.user_id));
  };

  if (isLoading) {
    return (
      <div className="trip-page-container trip-workspace" aria-busy="true">
        <div className="skeleton hero-skeleton" />
        <div className="loading-container" role="status"><div className="spinner" aria-hidden="true" /><p>Loading trip…</p></div>
      </div>
    );
  }

  if (errorMsg) {
    const noAccess = error?.response?.status === 404 || error?.response?.status === 403;
    return (
      <div className="page page--narrow">
        <div className="empty-state" role="alert">
          <span className="empty-state__icon" aria-hidden="true"><Users size={22} /></span>
          <h1 className="empty-state__title">{noAccess ? 'This trip isn’t available to you' : 'This trip couldn’t be loaded'}</h1>
          <p className="empty-state__text">
            {noAccess
              ? 'It may have been removed, or the host may have removed you from it. Ask the host for a new invite if you think this is a mistake.'
              : errorMsg}
          </p>
          <Link to="/trips" className="btn btn-primary">Back to your trips</Link>
        </div>
      </div>
    );
  }

  if (!trip) return null;

  const isHost = Boolean(user && Number(trip.host_id) === Number(user.id));
  const members = membersQuery.data || [];
  const transferableMembers = members.filter((m) => Number(m.user_id) !== Number(trip.host_id));
  const isTripEnded = trip?.status === 'ended' || trip?.trip_status === 'ended' ||
    Boolean(trip?.end_date && trip.end_date < new Date().toISOString().slice(0, 10));

  return (
    <div className="trip-page-container trip-workspace">
      <header className="trip-hero" data-phase={tripPhase(trip)}>
        <div className="trip-hero__art"><DestinationArt destination={trip.destination} title={trip.title} /></div>
        <div className="trip-hero__body">
          <Link to="/trips" className="trip-workspace-back"><ArrowLeft size={15} aria-hidden="true" /> All trips</Link>
          <div className="trip-hero__row">
            <div className="trip-hero__heading">
              <div className="trip-hero__badges">
                <span className={`badge ${tripPhase(trip) === 'live' ? 'badge--live' : tripPhase(trip) === 'ended' ? '' : 'badge--accent'}`}>
                  {tripPhase(trip) === 'live' && <span className="status-dot status-dot--live" aria-hidden="true" />}
                  {phaseLabel(trip)}
                </span>
                <span className="badge">{isHost ? 'You’re the host' : 'Member'}</span>
              </div>
              <h1 className="trip-hero__title">{trip.title}</h1>
              <div className="trip-workspace-meta">
                <span><MapPin size={15} aria-hidden="true" /> {trip.destination}</span>
                <span><CalendarDays size={15} aria-hidden="true" /> {formatTripDates(trip)}</span>
                {members.length > 0 && (
                  <span className="trip-hero__members">
                    <span className="avatar-stack" aria-hidden="true">
                      {members.slice(0, 4).map((member) => (
                        <span key={member.user_id} className="avatar" title={member.name}>{initialsOf(member.name)}</span>
                      ))}
                    </span>
                    {members.length} {members.length === 1 ? 'traveller' : 'travellers'}
                  </span>
                )}
              </div>
            </div>
            <div className="page-header-actions">
              {!isOfflineReadOnly && (
                <Link to={`/trips/${trip.id}/expenses`} className="btn btn-secondary btn-sm">
                  <Wallet size={16} aria-hidden="true" />
                  Expenses &amp; splits
                </Link>
              )}
              {isHost && !isTripEnded && !isOfflineReadOnly && (
                <button
                  type="button"
                  onClick={handleEndTrip}
                  disabled={endTripMutation.isPending}
                  className="btn btn-danger-outline btn-sm"
                >
                  <Flag size={16} aria-hidden="true" />
                  {endTripMutation.isPending ? 'Ending…' : 'End trip'}
                </button>
              )}
            </div>
          </div>
        </div>
      </header>

      {isOfflineSnapshot && (
        <div className="alert alert-success" role="status">
          Offline saved copy — this trip view is read-only. Saved plans are available from the Plan tab. Live convoy, RSVP, expenses and host actions are unavailable offline.
        </div>
      )}
      {!isOfflineSnapshot && isOfflineReadOnly && (
        <div className="alert alert-error" role="status">
          Connection unavailable. This trip view is read-only until the app reconnects.
        </div>
      )}

      {/* Page-level lifecycle feedback (visible across all tabs) */}
      {tripActionError && (
        <div className="trip-management-message error" role="alert" style={{ marginBottom: '14px' }}>
          {tripActionError}
        </div>
      )}
      {tripActionNotice && (
        <div className="trip-management-message success" role="status" style={{ marginBottom: '14px' }}>
          {tripActionNotice}
        </div>
      )}

      <nav className="trip-tabs-bar" role="tablist" aria-label="Trip sections">
        {visibleTabs.map(({ id, label, Icon }, index) => (
          <button
            key={id}
            id={`trip-tab-${id}`}
            type="button"
            role="tab"
            aria-selected={activeTab === id}
            aria-controls={`trip-section-${id}`}
            tabIndex={activeTab === id ? 0 : -1}
            className={`trip-tab-btn ${activeTab === id ? 'active' : ''}`}
            onClick={() => setActiveTab(id)}
            onKeyDown={(event) => handleTabKey(event, index)}
          >
            <Icon size={16} aria-hidden="true" />
            <span>{label}</span>
            {id === 'rsvp' && rsvpSummary?.counts?.pending > 0 && (
              <span className="trip-tab-badge">{rsvpSummary.counts.pending}</span>
            )}
          </button>
        ))}
      </nav>

      {/* Tab 1: Overview (Glance Card + Trip Info & Invite) */}
      {activeTab === 'overview' && (
        <div className="trip-tab-panel" role="tabpanel" id="trip-section-overview" aria-labelledby="trip-tab-overview">
          <TripGlanceCard
            trip={trip}
            rsvpSummary={rsvpSummary}
            convoyMembers={isOfflineReadOnly ? [] : convoyMembers}
            onOpenTab={isOfflineReadOnly ? () => {} : setActiveTab}
          />

          <div className="trip-detail-card">
            <div className="trip-meta-section">
              <div className="trip-meta-item">
                <label>Destination</label>
                <p>{trip.destination}</p>
              </div>
              <div className="trip-meta-item">
                <label>Start Date</label>
                <p>{trip.start_date}</p>
              </div>
              <div className="trip-meta-item">
                <label>End Date</label>
                <p>{trip.end_date}</p>
              </div>
              <div className="trip-meta-item">
                <label>Your Role</label>
                <p>{isHost ? 'Trip Host (Creator)' : 'Trip Member'}</p>
              </div>
              <div className="trip-meta-item">
                <label>Meeting Point</label>
                <p>
                  {trip.meeting_point_name
                    ? `${trip.meeting_point_name} (${Number(trip.meeting_point_lat).toFixed(4)}, ${Number(trip.meeting_point_lng).toFixed(4)})`
                    : 'Not set yet'}
                </p>
              </div>
            </div>

            {isHost && !isTripEnded && !isOfflineReadOnly && (
              <form className="rsvp-deadline-form" onSubmit={handleSaveMeetingPoint} style={{ marginBottom: '20px' }}>
                <div style={{ fontSize: '0.84rem', fontWeight: 700, marginBottom: '10px' }}>
                  Host Control — Set / Update Meeting Point
                </div>
                {meetingActionError && (
                  <div className="trip-management-message error" role="alert" style={{ marginBottom: '10px' }}>
                    {meetingActionError}
                  </div>
                )}
                {meetingActionNotice && (
                  <div className="trip-management-message success" role="status" style={{ marginBottom: '10px' }}>
                    {meetingActionNotice}
                  </div>
                )}
                <div className="rsvp-deadline-controls" style={{ alignItems: 'flex-end' }}>
                  <div style={{ flex: '2 1 180px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    <label htmlFor="meeting-point-name" style={{ margin: 0, fontSize: '0.78rem', fontWeight: 600 }}>
                      Location Name
                    </label>
                    <input
                      id="meeting-point-name"
                      type="text"
                      placeholder="e.g. Panaji Bus Stand"
                      value={meetingName}
                      onChange={(e) => setMeetingName(e.target.value)}
                    />
                  </div>
                  <div style={{ flex: '1 1 110px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    <label htmlFor="meeting-point-lat" style={{ margin: 0, fontSize: '0.78rem', fontWeight: 600 }}>
                      Latitude
                    </label>
                    <input
                      id="meeting-point-lat"
                      type="number"
                      step="any"
                      placeholder="e.g. 15.4909"
                      value={meetingLat}
                      onChange={(e) => setMeetingLat(e.target.value)}
                    />
                  </div>
                  <div style={{ flex: '1 1 110px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    <label htmlFor="meeting-point-lng" style={{ margin: 0, fontSize: '0.78rem', fontWeight: 600 }}>
                      Longitude
                    </label>
                    <input
                      id="meeting-point-lng"
                      type="number"
                      step="any"
                      placeholder="e.g. 73.8278"
                      value={meetingLng}
                      onChange={(e) => setMeetingLng(e.target.value)}
                    />
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    aria-expanded={showMeetingPicker}
                    onClick={() => setShowMeetingPicker((visible) => !visible)}
                  >
                    {showMeetingPicker ? 'Hide Map Picker' : 'Pick on Map'}
                  </button>
                  <button
                    type="submit"
                    className="btn btn-primary btn-sm"
                    disabled={meetingPointMutation.isPending}
                  >
                    {meetingPointMutation.isPending ? 'Saving...' : 'Save Meeting Point'}
                  </button>
                </div>
                {showMeetingPicker && (
                  <MeetingPointPicker
                    latitude={meetingLat}
                    longitude={meetingLng}
                    onPick={({ latitude, longitude }) => {
                      setMeetingLat(String(latitude));
                      setMeetingLng(String(longitude));
                    }}
                  />
                )}
              </form>
            )}

            {!isOfflineReadOnly && (
              <SmartStopsPanel
                key={trip.id}
                tripId={trip.id}
                origin={ownStopSearchOrigin || routeDestination}
                originLabel={ownStopSearchOrigin ? 'your live location' : 'the meeting point'}
                canSetMeetingPoint={isHost && !isTripEnded}
                isSaving={meetingPointMutation.isPending}
                onSelect={handleSelectStop}
              />
            )}

            <div className="trip-description">
              <label>Description</label>
              <p style={{ color: trip.description ? 'var(--text-color)' : 'var(--text-muted)', whiteSpace: 'pre-wrap' }}>
                {trip.description || 'No description provided for this trip.'}
              </p>
            </div>

            <div className="trip-share-box">
              <h3>Invite Friends to This Trip</h3>
              <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', marginBottom: '15px' }}>
                Share the unique 8-character code, invite link, or QR code with travelers so they can join your group trip.
              </p>

              <div className="trip-invite-layout">
                <div className="trip-invite-details">
              <div className="code-display-row">
                <div>
                  <span className="trip-code-large">{trip.trip_code}</span>
                </div>
                <button
                  type="button"
                  onClick={handleCopyCode}
                  className="btn btn-secondary btn-sm"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                >
                  {copyCodeSuccess ? <><Check size={14} /> Code Copied!</> : <><Copy size={14} /> Copy Code</>}
                </button>
                {copyCodeSuccess && <span className="copy-feedback">Copied to clipboard!</span>}
              </div>

              <div style={{ marginTop: '15px' }}>
                <label style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-muted)' }}>
                  Shareable Link
                </label>
                <div className="share-link-row" style={{ marginTop: '5px' }}>
                  <input
                    type="text"
                    readOnly
                    value={shareableUrl}
                    className="share-link-input" aria-label="Invite link"
                  />
                  <button
                    type="button"
                    onClick={handleCopyLink}
                    className="btn btn-primary btn-sm"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                  >
                    {copyLinkSuccess ? <><Check size={14} /> Link Copied!</> : <><Share2 size={14} /> Copy Link</>}
                  </button>
                </div>
                {copyLinkSuccess && <div className="copy-feedback">Link copied! Share it with your group.</div>}
              </div>
                </div>
              <div className="trip-qr-panel">
                <QRCodeSVG value={shareableUrl} size={168} level="M" includeMargin title={`Join ${trip.title} on ConvoySync`} />
                <span>Scan to open the invite link</span>
              </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'plan' && (
        <div className="trip-tab-panel" role="tabpanel" id="trip-section-plan" aria-labelledby="trip-tab-plan">
          <TripPlanWorkspace
            key={`${trip.id}:${user.id}`}
            trip={trip}
            user={user}
            canEdit={isHost && !isTripEnded && !isOfflineReadOnly}
            destination={routeDestination}
            isOfflineReadOnly={isOfflineReadOnly}
            cacheTripId={tripId}
            onOpenConvoy={() => setActiveTab('convoy')}
            onPlanChanged={refreshPlanMeetingPoint}
            searchOrigin={ownStopSearchOrigin || routeDestination}
            searchOriginLabel={ownStopSearchOrigin ? 'your live location' : 'the meeting point'}
          />
        </div>
      )}

      {/* RSVP & Members */}
      {activeTab === 'rsvp' && (
        <div className="trip-tab-panel" role="tabpanel" id="trip-section-rsvp" aria-labelledby="trip-tab-rsvp">
          <TripRsvpPanel
            tripId={trip.id}
            isHost={isHost}
            rsvpSummary={rsvpSummary}
            isLoading={isRsvpLoading}
            isOfflineReadOnly={isOfflineReadOnly}
            onRsvpUpdated={handleRsvpUpdated}
          />

          {/* PR #47: trip roster and host controls */}
          <section className="trip-members-panel" aria-labelledby="trip-members-heading" style={{ marginTop: '20px' }}>
            <div className="trip-members-heading-row"><div><h2 id="trip-members-heading">Trip Members</h2><p>Manage who belongs to this trip and who has host permissions.</p></div><span className="trip-member-count">{membersQuery.isLoading ? '…' : members.length} members</span></div>
            {memberActionError && <div className="trip-management-message error" role="alert">{memberActionError}</div>}
            {memberActionNotice && <div className="trip-management-message success" role="status">{memberActionNotice}</div>}
            {membersQuery.isLoading ? <p className="trip-members-empty">Loading members…</p> : membersQuery.isError ? <p className="trip-management-message error" role="alert">{getRequestError(membersQuery.error)}</p> : (
              <div className="trip-members-list">{members.map((member) => {
                const memberIsHost = Number(member.user_id) === Number(trip.host_id);
                const isCurrentUser = Number(member.user_id) === Number(user?.id);
                return <div className="trip-member-row" key={member.user_id}>
                  <div className="trip-member-identity"><span className="trip-member-avatar" aria-hidden="true">{(member.name || 'M').trim().charAt(0).toUpperCase()}</span><div><strong>{member.name || `Member #${member.user_id}`}{isCurrentUser ? ' (You)' : ''}</strong><span>{memberIsHost ? 'Trip host' : 'Trip member'}</span></div></div>
                  <div className="trip-member-actions">{memberIsHost ? <span className="trip-role-pill host"><Crown size={13} /> Host</span> : <span className="trip-role-pill">Member</span>}
                    {isHost && !memberIsHost && <button type="button" className="btn btn-remove-member btn-sm" onClick={() => handleRemoveMember(member)} disabled={removeMutation.isPending} aria-label={`Remove ${member.name || 'member'} from trip`}><UserMinus size={14} /> Remove</button>}
                  </div></div>;
              })}{members.length === 0 && <p className="trip-members-empty">No members found for this trip.</p>}</div>
            )}
            {isHost && !membersQuery.isLoading && !membersQuery.isError && transferableMembers.length > 0 && <form className="trip-transfer-form" onSubmit={handleTransferHost}><div><label htmlFor="new-trip-host">Transfer host ownership</label><p>The selected member becomes the host. Your role changes to Member.</p></div><div className="trip-transfer-controls"><select id="new-trip-host" value={selectedNewHostId} onChange={(event) => setSelectedNewHostId(event.target.value)} required><option value="">Select a member</option>{transferableMembers.map((m) => <option key={m.user_id} value={m.user_id}>{m.name || `Member #${m.user_id}`}</option>)}</select><button type="submit" className="btn btn-primary btn-sm" disabled={!selectedNewHostId || transferMutation.isPending}>{transferMutation.isPending ? 'Transferring…' : 'Transfer Host'}</button></div></form>}
            {!isHost && <p className="trip-member-permission-note">Only the trip host can transfer ownership or remove members.</p>}
          </section>
        </div>
      )}

      {/* Tab 3: Live Convoy */}
      {activeTab === 'convoy' && (
        <div className="trip-tab-panel" role="tabpanel" id="trip-section-convoy" aria-labelledby="trip-tab-convoy">
          {nextStop && <TripMeetingPoint destination={routeDestination} nextStop={nextStop} />}
          <ConvoyTracker
            tripId={trip.id}
            tripTitle={trip.title}
            isHost={isHost}
            onTelemetryUpdate={setLiveConvoyMembers}
            onTripEnded={() => queryClient.invalidateQueries({ queryKey: ['trip', tripId, user?.id] })}
            isEnded={isTripEnded}
            tripStatus={trip.status || (isTripEnded ? 'ended' : 'active')}
            realtimeEpoch={trip.realtime_epoch ?? 1}
            destination={routeDestination}
            route={routeRenderState}
            simulateTimeout={isDevSimulateTimeout}
            onToggleSimulateTimeout={handleToggleSimulateTimeout}
          />
        </div>
      )}

      {activeTab === 'bookings' && !isOfflineReadOnly && (
        <div className="trip-tab-panel" role="tabpanel" id="trip-section-bookings" aria-labelledby="trip-tab-bookings">
          <TripRecordsPanel trip={trip} userId={user.id} canEdit={isHost && !isTripEnded} />
        </div>
      )}

      {activeTab === 'lists' && !isOfflineReadOnly && (
        <div className="trip-tab-panel trip-lists-collaboration" role="tabpanel"
          id="trip-section-lists" aria-labelledby="trip-tab-lists">
          <TripListsPanel key={`${trip.id}:${user.id}`} trip={trip} userId={user.id}
            members={members} isHost={isHost} canWrite={!isTripEnded} />
        </div>
      )}

      {activeTab === 'collaboration' && !isOfflineReadOnly && (
        <div className="trip-tab-panel trip-lists-collaboration" role="tabpanel"
          id="trip-section-collaboration" aria-labelledby="trip-tab-collaboration">
          <TripCollaborationPanel key={`${trip.id}:${user.id}`} tripId={trip.id} userId={user.id}
            isHost={isHost} canWrite={!isTripEnded} />
        </div>
      )}

      {activeTab === 'files' && !isOfflineReadOnly && (
        <div className="trip-tab-panel" role="tabpanel" id="trip-section-files" aria-labelledby="trip-tab-files">
          <TripFilesPanel key={`${trip.id}:${user.id}`} trip={trip} userId={user.id}
            isHost={isHost} canWrite={!isTripEnded} />
        </div>
      )}

      {activeTab === 'journal' && !isOfflineReadOnly && (
        <div className="trip-tab-panel" role="tabpanel" id="trip-section-journal" aria-labelledby="trip-tab-journal">
          <TripJournalPanel key={`${trip.id}:${user.id}`} trip={trip} userId={user.id}
            canEdit={isHost && isTripEnded} />
        </div>
      )}

      {/* Tab 4: Expenses */}
      {activeTab === 'expenses' && (
        <div className="trip-tab-panel" role="tabpanel" id="trip-section-expenses" aria-labelledby="trip-tab-expenses">
          <TripCostsPanel key={`${trip.id}:${user.id}`} tripId={trip.id} userId={user.id} canEdit={isHost && !isTripEnded} />
          <div className="trip-detail-card" style={{ textAlign: 'center', padding: '36px 24px' }}>
            <DollarSign size={32} style={{ color: 'var(--primary-color)', marginBottom: '10px' }} />
            <h3 style={{ marginBottom: '8px' }}>Trip Expenses &amp; Settlements</h3>
            <p style={{ color: 'var(--text-muted)', marginBottom: '20px' }}>
              Log shared expenses, review splits, dispute entries, or settle balances with your group.
            </p>
            <Link to={`/trips/${trip.id}/expenses`} className="btn btn-primary">
              Open Expense Dashboard &rarr;
            </Link>
          </div>
        </div>
      )}
    </div>
  );
};

export default TripDetails;
