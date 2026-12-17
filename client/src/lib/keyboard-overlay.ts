// Keeps what you're typing above the on-screen keyboard in the Android app.
//
// Android 15 draws apps edge to edge, and the installed app (up to 1.3)
// doesn't shrink its web view for the keyboard: it slides up OVER the page,
// so a chat's composer, pinned to the bottom of an `h-dvh` screen, ends up
// hidden behind it. MainActivity now resizes the web view for the keyboard
// (from the next app release); this covers phones still on an older build,
// and it switches itself off wherever the page does shrink.
//
// How: when a text field gets focus and the page hasn't shrunk a moment
// later, the keyboard must be overlaying it. We then reserve the keyboard's
// height and let CSS lift full-height screens by that much (index.css:
// html.vf-kb-overlay), so a chat's composer sits on top of the keyboard.
//
// The height: measured where the web view can tell us (the VirtualKeyboard
// API), and remembered on this phone once known. Otherwise a typical
// keyboard's height (278px). That used to be 42% of the whole
// screen, which on most phones left a band of empty page between the
// composer and the keyboard (reported on a Samsung, Dec 2026).
import { isNativeApp } from "./native";

/** Fired on window when the space kept for the keyboard changes. */
export const KEYBOARD_EVENT = "vf-keyboard";

const TEXT_INPUT = /^(text|search|email|url|tel|password|number)$/;

function isTextField(el: Element | null): el is HTMLElement {
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement) return !el.readOnly;
  if (el instanceof HTMLInputElement) return TEXT_INPUT.test(el.type || "text") && !el.readOnly;
  return (el as HTMLElement).isContentEditable;
}

/** html.vf-kb-open while the keyboard is up on a phone (app or browser):
 *  the bottom tab bar steps aside instead of riding on top of the keyboard,
 *  and the field being typed in is kept in view. */
function trackKeyboardOpen() {
  if (!window.matchMedia?.("(pointer: coarse)").matches) return;
  const root = document.documentElement;
  let base = window.innerHeight;
  const sync = () => {
    const el = document.activeElement;
    const open = isTextField(el) && (window.innerHeight < base - 120 || root.classList.contains("vf-kb-overlay"));
    if (!isTextField(el)) base = window.innerHeight;
    if (open === root.classList.contains("vf-kb-open")) return;
    root.classList.toggle("vf-kb-open", open);
    if (open && el) requestAnimationFrame(() => (el as HTMLElement).scrollIntoView({ block: "nearest" }));
  };
  window.addEventListener("resize", sync);
  window.addEventListener("orientationchange", () => { base = window.innerHeight; });
  document.addEventListener("focusout", () => window.setTimeout(sync, 100));
  new MutationObserver(sync).observe(root, { attributes: true, attributeFilter: ["class"] });
}

/** A phone keyboard with its suggestion or tool strip, in CSS pixels. Its
 *  height hardly changes with the screen's (Samsung's and Gboard's default
 *  layouts are both about this tall), so a fixed height fits far more
 *  phones than a share of the screen did. Worked out from two screenshots
 *  on the reported Samsung: 33% of the page left a 20px gap and 262px
 *  covered 17px of the composer, so its keyboard is about 276px; 278
 *  leaves the composer a hair above it. */
const TYPICAL_KEYBOARD_PX = 278;
/** Landscape and short screens: the keyboard takes at most this much. */
const MAX_SHARE = 0.55;
const typicalKeyboard = (pageHeight: number) => Math.min(TYPICAL_KEYBOARD_PX, pageHeight * MAX_SHARE);
const STORE_KEY = "vf-kb-height";

type VirtualKeyboardLike = EventTarget & { overlaysContent: boolean; boundingRect: DOMRect };
const virtualKeyboard = (): VirtualKeyboardLike | null =>
  ((navigator as unknown as { virtualKeyboard?: VirtualKeyboardLike }).virtualKeyboard ?? null);

const orientationKey = () => `${STORE_KEY}:${window.innerWidth > window.innerHeight ? "land" : "port"}:${window.innerWidth}`;

function rememberedHeight(): number | null {
  try {
    const v = Number(localStorage.getItem(orientationKey()));
    return Number.isFinite(v) && v > 120 ? v : null;
  } catch {
    return null;
  }
}

function rememberHeight(px: number) {
  try {
    localStorage.setItem(orientationKey(), String(Math.round(px)));
  } catch {
    /* private mode: just this time */
  }
}

export function initKeyboardOverlay() {
  trackKeyboardOpen();
  if (!isNativeApp() || !/android/i.test(navigator.userAgent)) return;

  const root = document.documentElement;
  let baseline = window.innerHeight;
  let check = 0;
  let resizes = false; // learned: this build resizes the page for the keyboard

  const clear = () => {
    root.classList.remove("vf-kb-overlay");
    root.style.removeProperty("--vf-kb");
    if (document.querySelector(".h-dvh")) window.scrollTo(0, 0);
    announce();
  };
  // Chats keep their newest message in view as the space changes
  // (hooks/use-keyboard-scroll.ts); the page itself doesn't resize, so
  // there's no resize event for them to hear.
  const announce = () => requestAnimationFrame(() => window.dispatchEvent(new Event(KEYBOARD_EVENT)));
  const lift = (kb: number) => {
    root.style.setProperty("--vf-kb", `${Math.round(kb)}px`);
    root.classList.add("vf-kb-overlay");
    // A full-height screen (a chat, a room) shrinks instead of scrolling:
    // the page must not scroll too, or the composer rides up off the
    // keyboard (index.css gives only other pages room to scroll).
    if (fullHeight()) window.scrollTo(0, 0);
    announce();
  };
  const fullHeight = () => !!document.querySelector(".h-dvh");
  // The field asked for its own scroll into view; on a chat that moves the
  // whole page up. Put it back.
  window.addEventListener("scroll", () => {
    if (root.classList.contains("vf-kb-overlay") && fullHeight() && window.scrollY !== 0) window.scrollTo(0, 0);
  }, { passive: true });

  // Where the web view reports the keyboard's real size, use it exactly,
  // and remember it for next time.
  const vk = virtualKeyboard();
  const measure = () => {
    const h = vk?.boundingRect?.height ?? 0;
    if (resizes) return;
    // Reported gone while the field still has focus (hidden with the back
    // gesture): drop the space we kept for it.
    if (h === 0 && root.classList.contains("vf-kb-overlay")) return clear();
    if (h <= 120) return;
    rememberHeight(h);
    if (root.classList.contains("vf-kb-overlay")) lift(h);
  };
  vk?.addEventListener("geometrychange", measure);

  window.addEventListener("resize", () => {
    // A real shrink while a field is focused means the native fix is in.
    if (isTextField(document.activeElement) && window.innerHeight < baseline - 120) {
      resizes = true;
      clear();
    }
    if (!isTextField(document.activeElement)) baseline = window.innerHeight;
  });

  const schedule = () => {
    window.clearTimeout(check);
    check = window.setTimeout(() => {
      const el = document.activeElement;
      if (!isTextField(el) || window.innerHeight < baseline - 120) return;
      // From here on the keyboard overlays the page: ask the web view to
      // report its size (only where it can; harmless elsewhere).
      if (vk && !vk.overlaysContent) {
        try { vk.overlaysContent = true; } catch { /* not supported */ }
      }
      const measured = vk?.boundingRect?.height ?? 0;
      lift(measured > 120 ? measured : rememberedHeight() ?? typicalKeyboard(baseline));
      // Bring the field itself into the space that's left.
      requestAnimationFrame(() => el.scrollIntoView({ block: "nearest" }));
    }, 380);
  };

  document.addEventListener("focusin", (e) => {
    if (resizes || !isTextField(e.target as Element)) return;
    schedule();
  });

  // The keyboard can be put away with the back gesture while the field
  // keeps its focus, and we're never told. A plain tap on an empty part of
  // a chat then lets the field go (the space under the composer closes);
  // scrolling the messages, or tapping one, leaves the keyboard up, as in
  // other chat apps. Tapping the field again brings the space back.
  let down: { x: number; y: number; t: number; target: Element } | null = null;
  document.addEventListener("pointerdown", (e) => {
    down = null;
    if (resizes) return;
    const target = e.target as Element;
    const el = document.activeElement;
    if (isTextField(el) && el === target) {
      if (!root.classList.contains("vf-kb-overlay")) schedule();
      return;
    }
    if (fullHeight() && isTextField(el)) down = { x: e.clientX, y: e.clientY, t: Date.now(), target };
  }, { capture: true });
  document.addEventListener("pointerup", (e) => {
    const d = down;
    down = null;
    if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 10 || Date.now() - d.t > 400) return;
    if (d.target.closest("form, button, [role=button], a, input, textarea, [data-testid^='message-']")) return;
    const el = document.activeElement;
    if (isTextField(el)) (el as HTMLElement).blur();
  }, { capture: true });
  document.addEventListener("pointercancel", () => { down = null; }, { capture: true });

  document.addEventListener("focusout", () => {
    window.clearTimeout(check);
    // Moving straight to another field keeps the keyboard up.
    window.setTimeout(() => {
      if (!isTextField(document.activeElement)) clear();
    }, 80);
  });
}
