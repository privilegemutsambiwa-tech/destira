// Who may see inside a room. Every route that hands out a room's people,
// photos, messages or invite link asks here first.
import type { Group } from "@shared/schema";
import { isPeopleOnly } from "@shared/lounge";
import { storage } from "./storage";
import { blockedEitherWay } from "./member-access";

export { isPeopleOnly };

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

/** Text someone typed, trimmed to what the room shows. Null if it isn't text. */
export const typedText = (v: unknown, max: number): string | null => (typeof v === "string" ? v.trim().slice(0, max) : null);

/** The parts of a room its hosts can rewrite. Who owns it, what kind of room
 *  it is, and whether it's an official one are never theirs to send. */
export function roomDetails(body: unknown): Partial<Pick<Group, "name" | "description">> {
  const b = (body ?? {}) as Record<string, unknown>;
  const name = typedText(b.name, ROOM_NAME_MAX);
  const description = typedText(b.description, ROOM_ABOUT_MAX);
  return { ...(name ? { name } : {}), ...(description !== null ? { description } : {}) };
}
export const ROOM_NAME_MAX = 80;
export const ROOM_ABOUT_MAX = 1000;

/** Why this person can't be let into this room, or null if they can. */
export function cantEnter(group: Group, count: number): string | null {
  if (isPeopleOnly(group)) return "This chat is only for the people in it.";
  if (typeof group.maxMembers === "number" && count >= group.maxMembers) return "This room is full.";
  return null;
}

/** May this member put that person in the room? Never across a block. */
export const mayAdd = async (adderId: string, targetId: string) => !(await blockedEitherWay(adderId, targetId));

/** May this member hand out the room's invite link? */
export function canInvite(group: Group, userId: string, member: { role: string | null } | null): boolean {
  if (group.ownerId === userId || member?.role === "owner" || member?.role === "admin") return true;
  return !!member && (!!group.canMembersAddOthers || group.privacyMode === "open");
}
