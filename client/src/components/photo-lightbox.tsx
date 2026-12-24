import { useState, useEffect, useCallback, useRef } from "react";
import { X, ChevronLeft, ChevronRight } from "lucide-react";
import { useBackToClose } from "@/lib/back-button";

interface LightboxPhoto {
  url: string;
}

interface PhotoLightboxProps {
  photos: LightboxPhoto[];
  initialIndex?: number;
  onClose: () => void;
}

/** Full, uncropped view of a photo exactly as uploaded (object-contain, not
 *  the object-cover crop every thumbnail/card uses) — tap the left/right
 *  third to step, arrow keys work, pinch to look closer, the X to close. */
export function PhotoLightbox({ photos, initialIndex = 0, onClose }: PhotoLightboxProps) {
  useBackToClose(true, onClose);
  const [index, setIndex] = useState(Math.min(Math.max(initialIndex, 0), Math.max(photos.length - 1, 0)));

  // Two fingers zoom; one finger then moves the photo around.
  const [view, setView] = useState({ scale: 1, x: 0, y: 0 });
  const grip = useRef<{ gap: number; x: number; y: number; from: typeof view } | null>(null);
  useEffect(() => setView({ scale: 1, x: 0, y: 0 }), [index]);
  const hold = (t: React.TouchList) => {
    if (!t.length) { grip.current = null; return; }
    const two = t.length > 1 ? t[1] : t[0];
    grip.current = { gap: Math.hypot(two.clientX - t[0].clientX, two.clientY - t[0].clientY), x: (t[0].clientX + two.clientX) / 2, y: (t[0].clientY + two.clientY) / 2, from: view };
  };
  const move = (t: React.TouchList) => {
    const g = grip.current;
    if (!g || (t.length < 2 && view.scale === 1)) return;
    const two = t.length > 1 ? t[1] : t[0];
    const scale = t.length > 1 && g.gap ? Math.min(4, Math.max(1, (g.from.scale * Math.hypot(two.clientX - t[0].clientX, two.clientY - t[0].clientY)) / g.gap)) : g.from.scale;
    setView(scale === 1 ? { scale, x: 0, y: 0 } : { scale, x: g.from.x + (t[0].clientX + two.clientX) / 2 - g.x, y: g.from.y + (t[0].clientY + two.clientY) / 2 - g.y });
  };

  const goPrev = useCallback(() => setIndex((i) => Math.max(0, i - 1)), []);
  const goNext = useCallback(() => setIndex((i) => Math.min(photos.length - 1, i + 1)), [photos.length]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") goPrev();
      else if (e.key === "ArrowRight") goNext();
      else if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [goPrev, goNext, onClose]);

  const current = photos[index];
  if (!current) return null;

  const handleAreaClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    if (photos.length < 2) return;
    if (x < rect.width / 3) goPrev();
    else if (x > (rect.width * 2) / 3) goNext();
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center"
      style={{ background: "rgba(0,0,0,0.96)" }}
      data-testid="photo-lightbox-overlay"
      onClick={onClose}
    >
      <button
        className="absolute top-4 right-4 z-10 w-9 h-9 rounded-full flex items-center justify-center text-white"
        style={{ background: "rgba(255,255,255,0.12)" }}
        onClick={(e) => { e.stopPropagation(); onClose(); }}
        aria-label="Close"
        data-testid="button-close-lightbox"
      >
        <X className="w-5 h-5" />
      </button>

      {photos.length > 1 && (
        <div
          className="absolute top-4 left-1/2 -translate-x-1/2 z-10 font-mono text-[11px] tracking-[0.14em] text-white/70"
          data-testid="text-lightbox-count"
        >
          {index + 1} / {photos.length}
        </div>
      )}

      <div
        className="relative w-full h-full flex items-center justify-center touch-none overflow-hidden"
        onTouchStart={(e) => hold(e.touches)}
        onTouchMove={(e) => move(e.touches)}
        onTouchEnd={(e) => hold(e.touches)}
        onClick={(e) => { e.stopPropagation(); handleAreaClick(e); }}
        data-testid="photo-lightbox-tap-area"
      >
        <img
          src={current.url}
          alt=""
          className="max-w-full max-h-full object-contain select-none"
          style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}
          onClick={(e) => e.stopPropagation()}
          data-testid="img-lightbox"
        />
      </div>

      {index > 0 && (
        <button
          className="absolute left-2 top-1/2 -translate-y-1/2 z-10 w-10 h-10 hidden md:flex items-center justify-center text-white/80 hover:text-white"
          onClick={(e) => { e.stopPropagation(); goPrev(); }}
          aria-label="Previous photo"
          data-testid="button-lightbox-prev"
        >
          <ChevronLeft className="w-7 h-7" />
        </button>
      )}
      {index < photos.length - 1 && (
        <button
          className="absolute right-2 top-1/2 -translate-y-1/2 z-10 w-10 h-10 hidden md:flex items-center justify-center text-white/80 hover:text-white"
          onClick={(e) => { e.stopPropagation(); goNext(); }}
          aria-label="Next photo"
          data-testid="button-lightbox-next"
        >
          <ChevronRight className="w-7 h-7" />
        </button>
      )}
    </div>
  );
}
