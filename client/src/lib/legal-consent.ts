// Whether the signed-in member has agreed to the current terms
// (server/legal-consent.ts). A yes is remembered on the device, so only the
// first visit after a change waits for the answer.
import { useQuery } from "@tanstack/react-query";
import { LEGAL_VERSION, type LegalConsentState } from "@shared/legal";

export const CONSENT_KEY = ["/api/legal/consent"] as const;
const storeKey = (userId: string) => `destira.legal.${LEGAL_VERSION}.${userId}`;

export function rememberAgreed(userId: string) {
  try { localStorage.setItem(storeKey(userId), "1"); } catch { /* storage blocked: asked the server each time */ }
}
function agreedHere(userId: string): boolean {
  try { return localStorage.getItem(storeKey(userId)) === "1"; } catch { return false; }
}

/** "ask": show the agreement. If the server can't be reached we don't lock
 *  anyone out; they're asked the next time it answers. */
export function useLegalGate(userId: string | undefined): "ok" | "wait" | "ask" {
  const known = !!userId && agreedHere(userId);
  const { data, isLoading } = useQuery<LegalConsentState>({ queryKey: CONSENT_KEY, enabled: !!userId && !known, staleTime: Infinity, retry: 1 });
  if (!userId || known) return "ok";
  if (isLoading) return "wait";
  // A page from before a change can't agree to words it isn't showing.
  if (!data || data.upToDate || data.version !== LEGAL_VERSION) return "ok";
  return "ask";
}
