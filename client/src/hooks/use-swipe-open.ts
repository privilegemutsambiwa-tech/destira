import { useRef, useState } from "react";
import { haptic } from "@/lib/haptics";

/**
 * Pull a row left to show the buttons behind it, right to put it back.
 * A mostly vertical move is left to the list's own scrolling.
 */
export function useSwipeOpen(width: number, open: boolean, onOpen: (open: boolean) => void) {
  const start = useRef<{ x: number; y: number } | null>(null);
  const horizontal = useRef<boolean | null>(null);
  /** The tap that ends a pull isn't a tap on the row. */
  const pulled = useRef(false);
  const [drag, setDrag] = useState<number | null>(null);
  const rest = open ? -width : 0;
  const end = () => {
    if (drag !== null) {
      const next = drag < (open ? -width * 0.7 : -width * 0.35);
      if (next !== open) haptic.tick();
      onOpen(next);
    }
    start.current = null;
    setDrag(null);
  };
  return {
    offset: drag ?? rest,
    dragging: drag !== null,
    wasPulled: () => { const p = pulled.current; pulled.current = false; return p; },
    handlers: {
      onTouchStart: (e: React.TouchEvent) => {
        pulled.current = false;
        horizontal.current = null;
        start.current = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
      },
      onTouchMove: (e: React.TouchEvent) => {
        if (!start.current) return;
        const dx = e.touches[0].clientX - start.current.x;
        const dy = e.touches[0].clientY - start.current.y;
        if (horizontal.current === null) {
          if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
          horizontal.current = Math.abs(dx) > Math.abs(dy) * 1.4;
        }
        if (!horizontal.current) return;
        pulled.current = true;
        setDrag(Math.max(-width, Math.min(0, rest + dx)));
      },
      onTouchEnd: end,
      onTouchCancel: end,
    },
  };
}
