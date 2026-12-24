import type React from "react";
import { Switch, Route, Redirect, useLocation } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { isNativeApp, syncNativePushToken } from "@/lib/native";
import { offlinePersister, shouldKeepOffline, OFFLINE_MAX_AGE, OFFLINE_BUSTER } from "@/lib/offline-cache";
import { LazyToaster } from "@/components/lazy-toaster";
import { useAuth } from "@/hooks/use-auth";
import { SideKeeper, useSide } from "@/lib/side";
import { SIDE_HOME } from "@shared/sides";
import { useProfile } from "@/hooks/use-profiles";
import { DestiraLoadingScreen } from "@/components/brand/logo";
import { ErrorBoundary } from "@/components/error-boundary";
import { withStaleBuildReload } from "@/lib/stale-build";
import { consumePendingInvite, resolvePendingInviteRoute, stashPendingEvent, stashPendingFriend } from "@/lib/pending-invite";
import { useEffect, useLayoutEffect, useState, lazy, createElement, Suspense, type ComponentType } from "react";

// Code-split and NOT linked from anywhere in the member app (no nav item, no
// Settings row) — reachable only by knowing the exact path. Own session
// cookie, own QueryClient, own auth; see client/src/admin/.
const AdminConsoleRoot = lazy(withStaleBuildReload(() => import("@/admin")));

// Code-split per route instead of one eager bundle — a first-time visitor
// used to download every screen's JS (Discover, every chat surface, events,
// onboarding, settings...) before Landing ever painted. NotFound and Landing
// stay eager: NotFound is tiny and used as a fallback everywhere, Landing is
// what an unauthenticated first visit actually renders, so lazy-loading it
// would just move the same wait earlier instead of removing it.
import NotFound from "@/pages/not-found";
import Landing from "@/pages/Landing";
import { OfflineBanner } from "@/components/offline-banner";
import { AppUpdatePrompt } from "@/components/app-update-prompt";
import { AppLockGate } from "@/components/app-lock";
import { CommandPalette } from "@/components/command-palette";
import { IncomingCallWatcher } from "@/components/incoming-call";
import { firstSessionNext } from "@/lib/first-session";
import { syncLanguage } from "@/lib/i18n";
import { useLegalGate } from "@/lib/legal-consent";
import { mayOpenBeforeEssentials, needsAgeGate } from "@shared/signup-test";
// lazy(), plus a way to fetch the screen's code ahead of time. Once fetched,
// the screen renders straight away instead of flashing the full-page loading
// logo while its code arrives (seconds on a slow connection, the first time
// each screen is opened). Decided once per mount, so a screen already showing
// never swaps component underneath itself.
type Screen = ComponentType<any> & { preload: () => Promise<unknown> };
// A screen whose file is gone after a deploy reloads the page into the new
// build instead of crashing (see lib/stale-build.ts).
function screen(importScreen: () => Promise<{ default: ComponentType<any> }>): Screen {
  const load = withStaleBuildReload(importScreen);
  let loaded: ComponentType<any> | undefined;
  let pending: Promise<unknown> | undefined;
  const Lazy = lazy(() => load().then((m) => { loaded = m.default; return m; }));
  const Screen = ((props: any) => {
    const [Ready] = useState(() => loaded);
    return createElement(Ready ?? Lazy, props);
  }) as Screen;
  Screen.preload = () => (pending ??= importScreen().then((m) => { loaded = m.default; }).catch(() => { pending = undefined; }));
  return Screen;
}

const Login = screen(() => import("@/pages/Login"));
const ForgotPassword = screen(() => import("@/pages/ForgotPassword"));
const ResetPassword = screen(() => import("@/pages/ResetPassword"));
const Signup = screen(() => import("@/pages/Signup"));
const AuthCallback = screen(() => import("@/pages/AuthCallback"));
const AuthEmailLink = screen(() => import("@/pages/AuthEmailLink"));
const Onboarding = screen(() => import("@/pages/Onboarding"));
const FirstPeople = screen(() => import("@/pages/FirstPeople"));
const MeetYourTwin = screen(() => import("@/pages/MeetYourTwin"));
const Invite = screen(() => import("@/pages/Invite"));
const Terms = screen(() => import("@/pages/Legal").then((m) => ({ default: m.Terms })));
const RefundPolicy = screen(() => import("@/pages/Legal").then((m) => ({ default: m.RefundPolicy })));
const CommunityRules = screen(() => import("@/pages/Legal").then((m) => ({ default: m.CommunityRules })));
const LegalConsent = screen(() => import("@/pages/LegalConsent").then((m) => ({ default: m.LegalConsent })));
const PrivacyPolicy = screen(() => import("@/pages/Legal").then((m) => ({ default: m.PrivacyPolicy })));
const CityPage = screen(() => import("@/pages/CityPage"));
const DeleteAccountInfo = screen(() => import("@/pages/Legal").then((m) => ({ default: m.DeleteAccountInfo })));
const Profile = screen(() => import("@/pages/Profile"));
const ProfileView = screen(() => import("@/pages/ProfileView"));
const Matches = screen(() => import("@/pages/Matches"));
const Discover = screen(() => import("@/pages/Discover"));
const Interviews = screen(() => import("@/pages/Interviews"));
const InterviewChat = screen(() => import("@/pages/InterviewChat"));
const Lounge = screen(() => import("@/pages/Lounge"));
const FriendsLounge = screen(() => import("@/pages/FriendsLounge"));
const Events = screen(() => import("@/pages/Events"));
const EventDetail = screen(() => import("@/pages/EventDetail"));
const EventDoor = screen(() => import("@/pages/EventDoor"));
const HostProfile = screen(() => import("@/pages/HostProfile"));
const EventPreferences = screen(() => import("@/pages/EventPreferences"));
const HostEvent = screen(() => import("@/pages/HostEvent"));
const PhotoManager = screen(() => import("@/pages/PhotoManager"));
const ProfilePreview = screen(() => import("@/pages/ProfilePreview"));
const ProfilePreviewFrame = screen(() => import("@/pages/ProfilePreviewFrame"));
const DirectChat = screen(() => import("@/pages/DirectChat"));
const TwinChat = screen(() => import("@/pages/TwinChat"));
const TwinDisclosure = screen(() => import("@/pages/TwinDisclosure"));
const Essentials = screen(() => import("@/pages/Essentials"));
// Design system gallery: development builds only, never shipped.
const DevGallery = import.meta.env.MODE === "development" ? screen(() => import("@/pages/DevGallery")) : null;
const Plans = screen(() => import("@/pages/Plans"));
const PlansPay = screen(() => import("@/pages/PlansPay"));
const Crown = screen(() => import("@/pages/Crown"));
const ProfileDetails = screen(() => import("@/pages/ProfileDetails"));
const Filters = screen(() => import("@/pages/Filters"));
const GroupChatPage = screen(() => import("@/pages/GroupChat"));
const RoomGames = screen(() => import("@/pages/RoomGames"));
const RoomTable = screen(() => import("@/pages/RoomTable"));
const DailyQuiz = screen(() => import("@/pages/DailyQuiz"));
const GroupInfoPage = screen(() => import("@/pages/GroupInfo"));
const GroupSettings = screen(() => import("@/pages/GroupSettings"));
const JoinGroup = screen(() => import("@/pages/JoinGroup"));
const Settings = screen(() => import("@/pages/Settings"));
const Notifications = screen(() => import("@/pages/Notifications"));
const Friends = screen(() => import("@/pages/Friends"));
const FriendsPeople = screen(() => import("@/pages/FriendsPeople"));
const FriendsPlans = screen(() => import("@/pages/FriendsPlans"));
const FriendsChats = screen(() => import("@/pages/FriendsChats"));
const FriendPost = screen(() => import("@/pages/FriendPost"));
const FriendPage = screen(() => import("@/pages/FriendPage"));
const Tables = screen(() => import("@/pages/Tables"));
const Circles = screen(() => import("@/pages/Circles"));
const Circle = screen(() => import("@/pages/Circle"));
const FriendPlan = screen(() => import("@/pages/FriendPlan"));
const Vouches = screen(() => import("@/pages/Vouches"));
const Wingman = screen(() => import("@/pages/Wingman"));
const Introductions = screen(() => import("@/pages/Introductions"));
const CrownTable = screen(() => import("@/pages/CrownTable"));
const Till = screen(() => import("@/pages/Till"));
const PublicEvent = screen(() => import("@/pages/PublicEvent"));
const VideoCall = screen(() => import("@/pages/VideoCall"));
const DateSafetyCheck = screen(() => import("@/pages/DateSafetyCheck"));

// The screens people move between all the time, fetched quietly once someone
// is signed in and the app has had a moment to settle, so tapping a tab or a
// chat opens it at once. Heaviest-used first.
const EVERYDAY_SCREENS = [
  Discover, Friends, FriendsPeople, FriendsPlans, FriendsChats, Matches, Lounge, FriendsLounge, Events, Profile, DirectChat, GroupChatPage,
  EventDetail, ProfileView, Settings, TwinChat, Interviews, Plans, HostEvent,
];
function usePreloadScreens(signedIn: boolean) {
  useEffect(() => {
    if (!signedIn) return;
    let cancelled = false;
    const idle = (fn: () => void) =>
      "requestIdleCallback" in window ? (window as any).requestIdleCallback(fn, { timeout: 3000 }) : setTimeout(fn, 1500);
    idle(async () => {
      // One at a time, so it never competes with what's on screen.
      for (const s of EVERYDAY_SCREENS) {
        if (cancelled) return;
        await s.preload();
      }
    });
    return () => { cancelled = true; };
  }, [signedIn]);
}

/** The Lounge tab is one address on both sides, with a page for each. */
function LoungeForSide() {
  return useSide() === "friends" ? <FriendsLounge /> : <Lounge />;
}

function ProtectedRoute({ component: Component, ...rest }: any) {
  const { user, isLoading } = useAuth();
  const [location, setLocation] = useLocation();
  // Only fetched once there's an actual session — otherwise a logged-out
  // visitor hitting a protected URL directly fires a doomed /api/profiles/me
  // request before the !user redirect below even has a chance to run.
  const { data: profile, isLoading: profileLoading } = useProfile(undefined, { enabled: !!user });
  const legal = useLegalGate(user?.id);

  // Gender + who they want to see are the two fields nothing else in the
  // product works without — matching, Discover, likes all assume both
  // exist. Enforced here, not just on the "/" landing redirect, so a
  // bookmarked or deep-linked URL can't skip past Essentials entirely
  // (how a real share of accounts ended up with neither ever set).
  // And a name and an 18+ date of birth (Part H3: the short sign-up asks
  // them in Essentials, and Google sign-ups never gave them before).
  const essentialsDone = !!profile?.gender && !!profile?.seekingGenders?.length && !needsAgeGate(profile);
  // A quick seat from a shared event link: name, 18+ and gender are enough to
  // open that event (and any other event page); everything else waits for
  // the rest of Essentials.
  const eventReady = mayOpenBeforeEssentials(profile, location);
  const mayStay = location === "/essentials" || eventReady;

  useEffect(() => {
    if (!isLoading && !user) {
      setLocation("/", { replace: true });
    } else if (user && !profileLoading && !essentialsDone && !mayStay) {
      setLocation("/essentials", { replace: true });
    }
  }, [user, isLoading, profileLoading, essentialsDone, mayStay, setLocation]);

  if (isLoading || (user && (profileLoading || legal === "wait"))) {
    return <DestiraLoadingScreen />;
  }

  if (!user) return null;
  // Before anything about them is asked or shown (pages/LegalConsent.tsx).
  if (legal === "ask") return <LegalConsent />;
  // Render nothing while the redirect above is in flight, rather than a
  // frame of the real page underneath — same reasoning as the !user case.
  if (!essentialsDone && !mayStay) return null;

  // Per-screen, not just app-wide: a crash in one screen's render must not
  // blank every screen reachable from it. Keyed on the route so navigating
  // away (even back to the same broken screen via a fresh mount) clears a
  // previously caught error instead of it sticking around.
  return (
    <ErrorBoundary resetKey={location}>
      <Component {...rest} />
    </ErrorBoundary>
  );
}

// A shared event link is worthless to a friend who isn't signed in yet if it
// just dead-ends at ProtectedRoute's generic redirect to "/" — this stashes
// which event they came for (same slot pending-invite.ts already uses for
// group links) before that happens, so Login/Signup send them back here
// once they're in, instead of the default landing spot.
function EventLinkGate({ params }: { params: { id?: string } }) {
  const { user, isLoading } = useAuth();
  useEffect(() => {
    if (!isLoading && !user && params.id) {
      stashPendingEvent(params.id);
    }
  }, [isLoading, user, params.id]);
  // Signed out: show the real event (public teaser) with a one-tap
  // "Save my seat" instead of bouncing them to the generic home page.
  if (!isLoading && !user && params.id) {
    return (
      <ErrorBoundary>
        <PublicEvent eventId={params.id} />
      </ErrorBoundary>
    );
  }
  return <ProtectedRoute component={EventDetail} params={params} />;
}

// A Friends page shared on WhatsApp: signed-out members come back to it once
// they're in.
function FriendLinkGate({ params }: { params: { userId?: string } }) {
  const { user, isLoading } = useAuth();
  const id = params.userId;
  useEffect(() => {
    if (!isLoading && !user && id && id !== "me") stashPendingFriend(id);
  }, [isLoading, user, id]);
  return <ProtectedRoute component={FriendPage} />;
}

function AuthenticatedHome() {
  const { data: profile, isLoading } = useProfile();
  const [, setLocation] = useLocation();
  const side = useSide();

  useEffect(() => {
    if (!isLoading) {
      // A fallback checkpoint for a pending group invite — Login/Signup's
      // own redirects (client/src/lib/pending-invite.ts) are the primary
      // path, but a page refresh mid-flow could land here first. Takes
      // priority over onboarding: joining a group doesn't need a finished
      // profile, and the whole point is not dropping this person on
      // Discover (or essentials/onboarding) instead of the group they came
      // from a WhatsApp forward to actually join.
      const pendingInvite = consumePendingInvite();
      if (pendingInvite) {
        setLocation(resolvePendingInviteRoute(pendingInvite), { replace: true });
      } else if (!profile || !profile.gender || !profile.seekingGenders?.length || needsAgeGate(profile)) {
        // Matching essentials come first — before the soul-mapping questions.
        setLocation("/essentials", { replace: true });
      } else if (!profile.onboardingCompleted) {
        // The twin questions, or for the first session test's "people
        // first" arm, 3 people before them (server/first-session.ts).
        firstSessionNext().then((next) => setLocation(next, { replace: true }));
      } else {
        // Back to the side they were last on.
        setLocation(SIDE_HOME[side], { replace: true });
      }
    }
  }, [profile, isLoading, side, setLocation]);

  return <DestiraLoadingScreen />;
}

function Router() {
  const { user, isLoading } = useAuth();
  const [location] = useLocation();
  usePreloadScreens(!!user);

  // In the app: whenever someone signs in (email or Google), link this
  // phone's notifications to them.
  useEffect(() => {
    if (user?.id && native) void syncNativePushToken();
  }, [user?.id]);
  // Their language follows the account (Part N, lib/i18n.ts).
  useEffect(() => {
    if (user?.id) void syncLanguage();
  }, [user?.id]);

  if (isLoading) {
    return <DestiraLoadingScreen />;
  }

  // Public routes (Landing/Login/Signup/...) don't go through ProtectedRoute,
  // so without a key here a crash on one of them (e.g. Login) would leave a
  // stale error screen showing after navigating to another (e.g. Signup) —
  // same resetKey-on-route-change fix ProtectedRoute already has below.
  return (
    <ErrorBoundary resetKey={location}>
    <SideKeeper />
    <Suspense fallback={<DestiraLoadingScreen />}>
    <Switch>
      {/* The app opens straight on sign-in: the marketing page is for the
          website, and its photos would have to come over the network. */}
      <Route path="/" component={user ? AuthenticatedHome : isNativeApp() ? Login : Landing} />
      <Route path="/login" component={Login} />
      {/* Public: the store listings and the law link to these. */}
      <Route path="/terms" component={Terms} />
      <Route path="/refunds" component={RefundPolicy} />
      <Route path="/rules" component={CommunityRules} />
      <Route path="/privacy" component={PrivacyPolicy} />
      {/* Public search pages: "Dating in Harare" (server/city-pages.ts). */}
      <Route path="/dating-in/:city">{(params) => <CityPage params={params as { city: string }} />}</Route>
      {DevGallery && <Route path="/dev/gallery" component={DevGallery} />}
      <Route path="/delete-account" component={DeleteAccountInfo} />
      <Route path="/redeem" component={Till} />
      <Route path="/forgot-password" component={ForgotPassword} />
      <Route path="/reset-password" component={ResetPassword} />
      <Route path="/signup" component={Signup} />
      <Route path="/auth/callback" component={AuthCallback} />
      <Route path="/auth/email" component={AuthEmailLink} />

      <Route path="/essentials">
        <ProtectedRoute component={Essentials} />
      </Route>
      <Route path="/onboarding">
        <ProtectedRoute component={Onboarding} />
      </Route>
      <Route path="/first-people">
        <ProtectedRoute component={FirstPeople} />
      </Route>
      <Route path="/meet-your-twin">
        <ProtectedRoute component={MeetYourTwin} />
      </Route>
      <Route path="/invite">
        <ProtectedRoute component={Invite} />
      </Route>
      <Route path="/profile">
        <ProtectedRoute component={Profile} />
      </Route>
      <Route path="/u/:userId">
        {(params) => <ProtectedRoute component={ProfileView} params={params} />}
      </Route>
      <Route path="/photos">
        <ProtectedRoute component={PhotoManager} />
      </Route>
      <Route path="/profile/details">
        <ProtectedRoute component={ProfileDetails} />
      </Route>
      <Route path="/profile/preview">
        <ProtectedRoute component={ProfilePreview} />
      </Route>
      <Route path="/profile/preview/frame">
        <ProtectedRoute component={ProfilePreviewFrame} />
      </Route>
      <Route path="/matches">
        <ProtectedRoute component={Matches} />
      </Route>
      <Route path="/discover">
        <ProtectedRoute component={Discover} />
      </Route>
      <Route path="/chats">
        <ProtectedRoute component={Interviews} />
      </Route>
      {/* The Chats list used to live at /interviews: old links, pushes and
          back routes still land there, so keep them working (with their
          ?filter=). /interviews/:id/chat below is unchanged. */}
      <Route path="/interviews">
        {() => <Redirect to={`/chats${window.location.search}`} replace />}
      </Route>
      <Route path="/interviews/:id/chat">
        {(params) => <ProtectedRoute component={InterviewChat} params={params} />}
      </Route>
      <Route path="/lounge">
        <ProtectedRoute component={LoungeForSide} />
      </Route>
      <Route path="/events">
        <ProtectedRoute component={Events} />
      </Route>
      <Route path="/wingman">
        <ProtectedRoute component={Wingman} />
      </Route>
      <Route path="/introductions">
        <ProtectedRoute component={Introductions} />
      </Route>
      <Route path="/vouches">
        <ProtectedRoute component={Vouches} />
      </Route>
      <Route path="/plans-board"><Redirect to="/friends/plans" replace /></Route>
      <Route path="/friends/plan/:id">
        <ProtectedRoute component={FriendPlan} />
      </Route>
      <Route path="/circles/:id">
        <ProtectedRoute component={Circle} />
      </Route>
      <Route path="/circles">
        <ProtectedRoute component={Circles} />
      </Route>
      <Route path="/tables">
        <ProtectedRoute component={Tables} />
      </Route>
      <Route path="/friends/people">
        <ProtectedRoute component={FriendsPeople} />
      </Route>
      <Route path="/friends/plans">
        <ProtectedRoute component={FriendsPlans} />
      </Route>
      <Route path="/friends/chats">
        <ProtectedRoute component={FriendsChats} />
      </Route>
      <Route path="/friends/post/:id">
        <ProtectedRoute component={FriendPost} />
      </Route>
      <Route path="/friends/u/:userId">{(params) => <FriendLinkGate params={params as { userId?: string }} />}</Route>
      <Route path="/friends">
        <ProtectedRoute component={Friends} />
      </Route>
      <Route path="/notifications">
        <ProtectedRoute component={Notifications} />
      </Route>
      <Route path="/settings/filters">
        <ProtectedRoute component={Filters} />
      </Route>
      <Route path="/settings/events">
        <ProtectedRoute component={EventPreferences} />
      </Route>
      <Route path="/events/host">
        <ProtectedRoute component={HostEvent} />
      </Route>
      <Route path="/hosts/:userId">
        {(params) => <ProtectedRoute component={HostProfile} params={params} />}
      </Route>
      <Route path="/events/:id/door">
        {(params) => <ProtectedRoute component={EventDoor} params={params} />}
      </Route>
      <Route path="/events/:id">
        {(params) => <EventLinkGate params={params} />}
      </Route>
      <Route path="/lounge/group/:groupId/info">
        {(params) => <ProtectedRoute component={GroupInfoPage} params={params} />}
      </Route>
      <Route path="/lounge/group/:groupId/settings">
        {(params) => <ProtectedRoute component={GroupSettings} params={params} />}
      </Route>
      {/* Before :gameId, which would match it. */}
      <Route path="/lounge/group/:groupId/games/daily">
        {(params) => <ProtectedRoute component={DailyQuiz} params={params} />}
      </Route>
      <Route path="/lounge/group/:groupId/games/:gameId">
        {(params) => <ProtectedRoute component={RoomTable} params={params} />}
      </Route>
      <Route path="/lounge/group/:groupId/games">
        {(params) => <ProtectedRoute component={RoomGames} params={params} />}
      </Route>
      <Route path="/lounge/group/:groupId">
        {(params) => <ProtectedRoute key={params.groupId} component={GroupChatPage} params={params} />}
      </Route>
      <Route path="/chat/:matchId">
        {(params) => <ProtectedRoute component={DirectChat} params={params} />}
      </Route>
      <Route path="/date-check/:id">
        {(params) => <ProtectedRoute component={DateSafetyCheck} params={params} />}
      </Route>
      <Route path="/call/:id">
        {(params) => <ProtectedRoute component={VideoCall} params={params} />}
      </Route>
      <Route path="/twin-chat">
        <ProtectedRoute component={TwinChat} />
      </Route>
      <Route path="/twin-disclosure">
        <ProtectedRoute component={TwinDisclosure} />
      </Route>
      <Route path="/plans">
        <ProtectedRoute component={Plans} />
      </Route>
      <Route path="/plans/pay">
        <ProtectedRoute component={PlansPay} />
      </Route>
      <Route path="/plans/pay/return">
        <ProtectedRoute component={PlansPay} />
      </Route>
      <Route path="/crown/table">
        <ProtectedRoute component={CrownTable} />
      </Route>
      <Route path="/crown">
        <ProtectedRoute component={Crown} />
      </Route>
      <Route path="/billing"><Redirect to="/plans" replace /></Route>
      <Route path="/upgrade"><Redirect to="/plans" replace /></Route>
      <Route path="/settings">
        <ProtectedRoute component={Settings} />
      </Route>
      <Route path="/join/:token">
        {(params) => <JoinGroup params={params} />}
      </Route>

      <Route component={NotFound} />
    </Switch>
    </Suspense>
    </ErrorBoundary>
  );
}

function App() {
  // Drops the inline pre-paint splash (client/index.html) the instant this
  // component's first commit is ready to paint — useLayoutEffect, not
  // useEffect, so removal happens in the same frame as the real UI's first
  // paint instead of one frame after it (which would show a flash of the
  // splash sitting over already-rendered content). Runs for both the member
  // app and /console below; either one being ready to paint is "the app can
  // paint" as far as the splash cares.
  useLayoutEffect(() => {
    document.getElementById("vf-splash")?.remove();
  }, []);

  // No theme effect here — the app is dark-only for now (index.css's :root
  // holds the dark palette unconditionally, no .dark class needed), so
  // there's nothing to apply after mount. The old version of this
  // (`classList.add("dark")` in a useEffect) had no state, no persistence,
  // and produced a frame of unstyled light before it ran; a real Light /
  // Dark / System setting replaces this when the light theme lands.

  // The admin console is a fully separate app: its own session cookie, own
  // QueryClient, own auth. Deciding this off window.location (not wouter)
  // means the member Router/auth hooks never mount for a /console request —
  // crossing the boundary is a full navigation, which is the right shape for
  // two surfaces that don't share a session.
  if (typeof window !== "undefined" && window.location.pathname.startsWith("/console")) {
    return (
      <ErrorBoundary>
        <Suspense fallback={null}>
          <AdminConsoleRoot />
        </Suspense>
      </ErrorBoundary>
    );
  }

  return (
    <AppQueryProvider>
      <LazyToaster />
      <OfflineBanner />
      <ErrorBoundary>
        <Router />
      </ErrorBoundary>
      <IncomingCallWatcher />
      <AppLockGate />
      <CommandPalette />
      <AppUpdatePrompt />
    </AppQueryProvider>
  );
}

// In the Android/iOS app the data cache is saved on the phone and restored at
// launch (lib/offline-cache.ts), so the app opens on its last-known screens
// even offline. Restored data is then refreshed as soon as there's a
// connection. The website keeps the plain in-memory cache.
const native = isNativeApp();
if (native) queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, gcTime: OFFLINE_MAX_AGE } });

function AppQueryProvider({ children }: { children: React.ReactNode }) {
  if (!native) return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  return (
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={{
        persister: offlinePersister,
        maxAge: OFFLINE_MAX_AGE,
        buster: OFFLINE_BUSTER,
        dehydrateOptions: { shouldDehydrateQuery: shouldKeepOffline },
      }}
      onSuccess={() => queryClient.invalidateQueries()}
    >
      {children}
    </PersistQueryClientProvider>
  );
}

export default App;
