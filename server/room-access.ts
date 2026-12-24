// Who may see inside a room. Every route that hands out a room's people,
// photos, messages or invite link asks here first.
import type { Group } from "@shared/schema";
import { storage } from "./storage";

/** Circles, Sunday Tables, plan chats and event chats exist only for the
 *  people in them: to anyone else they aren't there at all. */
export const isPeopleOnly = (g: Pick<Group, "type" | "isEventChat">) =>
  !!g.isEventChat || g.type === "circle" || g.type === "table" || g.type === "plan";

/** The room and this person's place in it. Null when there's no such room, or
 *  none they may know about. */
export async function roomFor(groupId: number, userId: string) {
  if (!Number.isInteger(groupId)) return null;
  const group = await storage.getGroup(groupId);
  if (!group) return null;
  const member = (await storage.getGroupMember(groupId, userId)) ?? null;
  if (!member && isPeopleOnly(group)) return null;
  return { group, member };
}

/** May this member hand out the room's invite link? */
export function canInvite(group: Group, userId: string, member: { role: string | null } | null): boolean {
  if (group.ownerId === userId || member?.role === "owner" || member?.role === "admin") return true;
  return !!member && (!!group.canMembersAddOthers || group.privacyMode === "open");
}
