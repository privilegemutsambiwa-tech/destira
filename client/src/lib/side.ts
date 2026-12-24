// Which side of Destira you're on, remembered between screens and visits
// (rules in shared/sides.ts). <SideKeeper> in App.tsx keeps this and the
// page's colours in step with where you are.
import { createElement, useLayoutEffect, useSyncExternalStore } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@/hooks/use-auth";
import { useProfile } from "@/hooks/use-profiles";
import { applyThemeColor } from "@/hooks/use-theme";
import { wantsFriends } from "@shared/friends";
import { isSide, sideFor, type Side } from "@shared/sides";

/** Also read by the boot script in client/index.html. */
const KEY = "destira-side";

function stored(): Side {
  try {
    const v = localStorage.getItem(KEY);
    return isSide(v) ? v : "love";
  } catch {
    return "love";
  }
}

let remembered: Side = stored();
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

export function rememberSide(side: Side) {
  if (side === remembered) return;
  remembered = side;
  try { localStorage.setItem(KEY, side); } catch { /* private mode: lasts for this visit */ }
  listeners.forEach((fn) => fn());
}

/**
 * The profile if a screen has already loaded it. Never fetches: during sign-up
 * that would save "no profile yet", and they'd be asked their name twice.
 */
const useLoadedProfile = () => useProfile(undefined, { enabled: false });

export function useSide(): Side {
  const [path] = useLocation();
  const { data: profile } = useLoadedProfile();
  const last = useSyncExternalStore(subscribe, () => remembered, () => remembered);
  return sideFor(path, last, profile ? ((profile as any).lookingFor ?? null) : undefined);
}

/** Remembers the side and dresses the page for it. */
export function SideKeeper() {
  const { user } = useAuth();
  // The website, sign-in and so on are Destira's own, whoever last used this phone.
  useDress("love", !user);
  return user ? createElement(MemberSide) : null;
}

function MemberSide() {
  const { data: profile } = useLoadedProfile();
  const side = useSide();
  const lookingFor = profile ? ((profile as any).lookingFor ?? null) : undefined;

  useLayoutEffect(() => {
    // Only looking in from Love: Friends isn't theirs to come back to yet.
    if (lookingFor !== undefined && (side === "love" || wantsFriends(lookingFor))) rememberSide(side);
  }, [side, lookingFor]);
  useDress(side);
  return null;
}

function useDress(side: Side, on = true) {
  useLayoutEffect(() => {
    if (!on) return;
    const root = document.documentElement;
    const before = root.getAttribute("data-side");
    root.setAttribute("data-side", side);
    applyThemeColor();
    if (!before || before === side) return;
    // Crossing over: the new side eases in, once (index.css).
    root.setAttribute("data-crossing", "");
    const t = setTimeout(() => root.removeAttribute("data-crossing"), 400);
    return () => { clearTimeout(t); root.removeAttribute("data-crossing"); };
  }, [side, on]);
}
