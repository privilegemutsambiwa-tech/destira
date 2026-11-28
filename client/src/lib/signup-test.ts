// Which version of sign-up this visitor sees (Part H3, shared/signup-test.ts).
// Picked once per device and kept, so coming back shows the same one. Asks
// the server whether the test is on; while it's off (or unreachable),
// today's sign-up.
import { useEffect, useState } from "react";
import { asSignupArm, pickSignupArm, type SignupArm } from "@shared/signup-test";

const KEY = "vf_signup_arm";
const SEEN = "vf_signup_view_counted";

function stored(): SignupArm | null {
  try {
    return asSignupArm(localStorage.getItem(KEY));
  } catch {
    return null;
  }
}

export function useSignupArm(): SignupArm | null {
  const [arm, setArm] = useState<SignupArm | null>(null);
  useEffect(() => {
    let live = true;
    fetch("/api/public/signup-test")
      .then((r) => (r.ok ? r.json() : { on: false }))
      .then((b) => {
        if (!live || !b?.on) return;
        let a = stored();
        if (!a) {
          a = pickSignupArm();
          try {
            localStorage.setItem(KEY, a);
          } catch {
            /* private mode: this visit only */
          }
        }
        setArm(a);
        // Counted once per visit, for the Funnel's "opened sign-up".
        try {
          if (sessionStorage.getItem(SEEN)) return;
          sessionStorage.setItem(SEEN, "1");
        } catch {
          /* counted anyway */
        }
        fetch("/api/public/signup-view", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ arm: a }),
        }).catch(() => {});
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return arm;
}
