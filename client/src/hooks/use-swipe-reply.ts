import { useRef, useState } from "react";
import { haptic } from "@/lib/haptics";

/** How far a message is pulled before letting go replies to it. */
const TRIGGER_PX = 56;
const MAX_PX = 80;

/**
 * Swipe a message to the right to reply to it, as in other chat apps.
 * Spread the returned handlers on the message row and use `offset` to slide
 * it (translateX) while it's pulled. A mostly vertical move is left to the
 * list's own scrolling; a tap still reaches the bubble.
 */
export function useSwipeReply(onReply: () => void, enabled = true) {
  const start = useRef<{ x: number; y: number } | null>(null);
  const horizontal = useRef<boolean | null>(null);
  const armed = useRef(false);
  const [offset, setOffset] = useState(0);

  const reset = () => {
    start.current = null;
    horizontal.current = null;
    armed.current = false;
    setOffset(0);
  };

  if (!enabled) return { offset: 0, handlers: {} };

  return {
    offset,
    handlers: {
      onTouchStart: (e: React.TouchEvent) => {
        if (e.touches.length !== 1) return;
        start.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
        horizontal.current = null;
        armed.current = false;
      },
      onTouchMove: (e: React.TouchEvent) => {
        if (!start.current) return;
        const dx = e.touches[0].clientX - start.current.x;
        const dy = e.touches[0].clientY - start.current.y;
        if (horizontal.current === null) {
          if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
          horizontal.current = dx > 0 && Math.abs(dx) > Math.abs(dy) * 1.4;
        }
        if (!horizontal.current) return;
        const next = Math.max(0, Math.min(MAX_PX, dx));
        if (next >= TRIGGER_PX && !armed.current) {
          armed.current = true;
          haptic.tick();
        } else if (next < TRIGGER_PX) {
          armed.current = false;
        }
        setOffset(next);
      },
      onTouchEnd: () => {
        const fire = armed.current;
        reset();
        if (fire) onReply();
      },
      onTouchCancel: reset,
    },
  };
}
