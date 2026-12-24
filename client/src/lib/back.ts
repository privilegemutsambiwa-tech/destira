// Back, for the whole app. Every page we open gets a number, kept in the
// browser's own history entry, and the addresses are kept beside it, so a
// Back button can tell what the member was really looking at before.
//
// The rule that keeps Back from going in circles: a Back button never adds a
// page to the history. It steps back to one that is already there, or takes
// the place of the page being left.
import { navigate } from "wouter/use-browser-location";

const INDEX = "destiraPage";
const STORE = "destira.trail";

let trail: string[] = [];

const here = () => window.location.pathname + window.location.search;
const pathOf = (url: string) => url.split(/[?#]/)[0];
const position = (): number => Number(window.history.state?.[INDEX] ?? 0);

function save() {
  try {
    sessionStorage.setItem(STORE, JSON.stringify(trail));
  } catch {
    /* storage unavailable: the trail lasts until a reload */
  }
}

/** How many steps back lands on a page that isn't the one on screen, or 0
 *  when there is none. */
export function stepsToPrevious(pages: string[], at: number): number {
  for (let i = at - 1; i >= 0; i--) if (pages[i] !== pages[at]) return at - i;
  return 0;
}

/** How many steps back the nearest visit to `path` is, or 0 when the member
 *  hasn't been there. */
export function stepsToPath(pages: string[], at: number, path: string): number {
  for (let i = at - 1; i >= 0; i--) if (pages[i] !== undefined && pathOf(pages[i]) === pathOf(path)) return at - i;
  return 0;
}

/** Once, before anything renders. */
export function initBack() {
  const { history } = window;
  if (typeof history.state?.[INDEX] === "number") {
    // A reload: pick the trail up where it was.
    try {
      trail = JSON.parse(sessionStorage.getItem(STORE) ?? "[]");
    } catch {
      trail = [];
    }
  }
  const push = history.pushState.bind(history);
  const replace = history.replaceState.bind(history);

  const record = (index: number) => {
    trail[index] = here();
    save();
  };
  history.replaceState = (state, unused, url) => {
    const index = position();
    replace({ ...state, [INDEX]: index }, unused, url);
    record(index);
  };
  history.pushState = (state, unused, url) => {
    // Tapping the tab you're already on isn't a new page.
    if (url != null && new URL(url, window.location.href).href === window.location.href) return history.replaceState(state, unused, url);
    const index = position() + 1;
    push({ ...state, [INDEX]: index }, unused, url);
    trail.length = Math.min(trail.length, index);
    record(index);
  };
  history.replaceState(history.state, "");
}

/** Back to the page they were on before this one. `fallback` is for someone
 *  who landed here directly (a notification, a shared link). */
export function goBack(fallback: string) {
  const steps = stepsToPrevious(trail, position());
  if (steps) window.history.go(-steps);
  else navigate(fallback, { replace: true });
}

/** Back to a named place ("Events", "Back to the chat"): the last time they
 *  were there, or that page in place of this one. Also for leaving a page
 *  that is finished with, such as a call that ended or a room they left. */
export function backTo(path: string) {
  const steps = stepsToPath(trail, position(), path);
  if (steps) window.history.go(-steps);
  else navigate(path, { replace: true });
}
