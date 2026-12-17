// The host's in-app scanner for door passes: the camera reads the QR and hands
// back the pass (attendee id + token) without leaving the door list. Works in
// the browser and in the Android app; the QR decoder only loads when opened.
import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";

export type ScannedPass = { a: number; t: string };

/** Reads a door pass link (/events/:id/door?a=..&t=..) for this event. */
export function parsePass(text: string, eventId: number): ScannedPass | null {
  try {
    const url = new URL(text, window.location.origin);
    const m = url.pathname.match(/^\/events\/(\d+)\/door\/?$/);
    if (!m || Number(m[1]) !== eventId) return null;
    const a = Number(url.searchParams.get("a"));
    const t = url.searchParams.get("t");
    return Number.isInteger(a) && a > 0 && t ? { a, t } : null;
  } catch {
    return null;
  }
}

export function DoorScanner({
  eventId,
  onPass,
  onClose,
}: {
  eventId: number;
  onPass: (pass: ScannedPass) => void;
  onClose: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [wrong, setWrong] = useState(false);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let raf = 0;
    let stopped = false;
    let last = "";
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });

    (async () => {
      try {
        const { default: jsQR } = await import("jsqr");
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
        if (stopped) return;
        const video = videoRef.current!;
        video.srcObject = stream;
        await video.play();
        const tick = () => {
          if (stopped) return;
          if (video.readyState >= 2 && ctx) {
            // A smaller frame decodes faster and is plenty for a phone screen QR.
            const w = 480;
            const h = Math.round((video.videoHeight / video.videoWidth) * w) || 360;
            canvas.width = w;
            canvas.height = h;
            ctx.drawImage(video, 0, 0, w, h);
            const found = jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: "dontInvert" });
            if (found?.data && found.data !== last) {
              last = found.data;
              const pass = parsePass(found.data, eventId);
              if (pass) {
                navigator.vibrate?.(60);
                onPass(pass);
              } else {
                setWrong(true);
                setTimeout(() => setWrong(false), 2000);
              }
              // The same code again only counts after a pause.
              setTimeout(() => { last = ""; }, 2500);
            }
          }
          raf = requestAnimationFrame(tick);
        };
        tick();
      } catch {
        setProblem("The camera didn't open. Allow camera access for Destira, or type the pass code below.");
      }
    })();

    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [eventId, onPass]);

  return (
    <div className="relative rounded-[20px] overflow-hidden border border-vf-line bg-black" data-testid="door-scanner">
      {problem ? (
        <p className="p-5 text-[14px] text-white/80">{problem}</p>
      ) : (
        <>
          <video ref={videoRef} playsInline muted className="w-full aspect-[4/3] object-cover" />
          <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
            <div className="w-[58%] aspect-square rounded-[18px] border-2 border-white/80" />
          </div>
          <div className="absolute inset-x-0 bottom-0 p-3 text-center text-[13px] text-white bg-black/50">
            {wrong ? "That isn't a pass for this event." : "Point the camera at a door pass."}
          </div>
        </>
      )}
      <button
        onClick={onClose}
        className="absolute top-2 right-2 w-9 h-9 rounded-full bg-black/60 text-white flex items-center justify-center"
        aria-label="Close the scanner"
        data-testid="button-close-scanner"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}
