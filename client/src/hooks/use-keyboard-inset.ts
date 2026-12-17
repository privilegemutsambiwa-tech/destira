import { useEffect, useState } from "react";
import { KEYBOARD_EVENT } from "@/lib/keyboard-overlay";

/**
 * How much of the bottom of the screen the on-screen keyboard covers, for a
 * `fixed` bottom sheet with a text field (a sheet doesn't shrink with the
 * page, so without this the keyboard slides over what's being typed).
 *
 * Two sources, whichever is larger:
 *  - the browser's visual viewport, where the keyboard shrinks it but not
 *    the layout (Chrome and Safari on phones);
 *  - --vf-kb, set by lib/keyboard-overlay.ts on Android app builds whose web
 *    view the keyboard simply covers.
 * Give the sheet's backdrop `paddingBottom: inset` and it sits on the keyboard.
 */
export function useKeyboardInset(): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    let raf = 0;
    const measure = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const fromViewport = vv ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0;
        const root = document.documentElement;
        const fromOverlay = root.classList.contains("vf-kb-overlay")
          ? parseFloat(getComputedStyle(root).getPropertyValue("--vf-kb")) || 0
          : 0;
        const next = Math.round(Math.max(fromViewport, fromOverlay));
        // Ignore browser-bar wobble; a keyboard is far taller than this.
        setInset(next > 80 ? next : 0);
      });
    };
    measure();
    vv?.addEventListener("resize", measure);
    vv?.addEventListener("scroll", measure);
    window.addEventListener(KEYBOARD_EVENT, measure);
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(raf);
      vv?.removeEventListener("resize", measure);
      vv?.removeEventListener("scroll", measure);
      window.removeEventListener(KEYBOARD_EVENT, measure);
      window.removeEventListener("resize", measure);
    };
  }, []);
  return inset;
}
