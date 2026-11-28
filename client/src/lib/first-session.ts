// Where a member goes after Essentials (Part H4, server/first-session.ts):
// the twin questions, or for the test's "people first" arm, 3 people first.
// Any failure falls back to today's order.
export async function firstSessionNext(): Promise<string> {
  try {
    const res = await fetch("/api/first-session", { credentials: "include" });
    if (!res.ok) return "/onboarding";
    const body = await res.json();
    return typeof body?.next === "string" && body.next.startsWith("/") ? body.next : "/onboarding";
  } catch {
    return "/onboarding";
  }
}
