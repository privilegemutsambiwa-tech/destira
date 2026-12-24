// Keeps "you have a message" honest everywhere: the chat list, the Lounge's
// room badges, the Activity bell, and the notifications in the phone's tray.
//
//  - refreshInbox(): re-reads the lists and counts. On when the app comes
//    back to the front and when a push arrives while it's open, so a new
//    message shows without leaving and coming back.
//  - clearTrayFor(tag): opening a chat or room takes its notifications out
//    of the phone's tray (app) or the browser's (web push), the way other
//    chat apps do. Pushes carry the tag (server/push.ts): dm-<matchId>,
//    lounge-<groupId>.
import { PushNotifications } from "@capacitor/push-notifications";
import { App } from "@capacitor/app";
import { queryClient } from "./queryClient";
import { isNativeApp } from "./native";

const INBOX_KEYS: unknown[][] = [
  ["/api/chat/threads"],
  ["/api/friends/chats"],
  ["/api/lounge/groups"],
  ["/api/activity/new"],
  ["/api/notifications/unread-count"],
  ["/api/notifications"],
];

export function refreshInbox() {
  for (const queryKey of INBOX_KEYS) queryClient.invalidateQueries({ queryKey });
}

export async function clearTrayFor(tag: string) {
  if (isNativeApp()) {
    try {
      const { notifications } = await PushNotifications.getDeliveredNotifications();
      const mine = notifications.filter((n) => n.tag === tag || (n.data as { tag?: string } | undefined)?.tag === tag);
      if (mine.length) await PushNotifications.removeDeliveredNotifications({ notifications: mine });
    } catch {
      /* no push on this build: nothing in the tray */
    }
    return;
  }
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    const shown = (await reg?.getNotifications({ tag })) ?? [];
    shown.forEach((n) => n.close());
  } catch {
    /* no service worker here */
  }
}

let started = false;

/** Once, at startup. */
export function initInboxFreshness() {
  if (started) return;
  started = true;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refreshInbox();
  });
  if (!isNativeApp()) return;
  App.addListener("appStateChange", ({ isActive }) => {
    if (isActive) refreshInbox();
  }).catch(() => {});
  PushNotifications.addListener("pushNotificationReceived", () => refreshInbox()).catch(() => {});
}
