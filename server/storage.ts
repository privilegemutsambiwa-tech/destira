import { db } from "./db";
import {
  profiles, matches, interviews, groups, groupMembers, directMessages, groupMessages,
  userPhotos, groupJoinRequests, groupInviteLinks, groupModerationLogs,
  polls, pollOptions, pollVotes, roomGames, roomGameScores, dailyQuizPlays, messageReactions, starredMessages,
  twinMemory, twinNotifications, subscriptions, payments, entitlements,
  twinProfilesStructured, twinMemoryFacts, twinMemorySummary,
  questions, userAnswers, questionSchedule, auditLogs,
  stories, storyMedia, storyLikes, storyComments, storyViews, plans, chatRequests,
  blockedUsers, supportTickets, dailyLikeCounts, inviteRequests, discoverPasses,
  type Profile, type InsertProfile, type UpdateProfileRequest,
  type Match, type Interview, type Group, type GroupMember, type DirectMessage, type GroupMessage,
  type GroupJoinRequest, type GroupInviteLink, type GroupModerationLog,
  type Poll, type PollOption, type PollVote, type MessageReaction, type StarredMessage,
  type UserPhoto, type TwinMemoryEntry, type TwinNotification,
  type Subscription, type Payment, type Entitlement,
  type TwinProfileStructured, type TwinMemoryFact, type TwinMemorySummaryEntry,
  type Question, type UserAnswer, type QuestionScheduleEntry, type AuditLog,
  type Story, type StoryMedia, type StoryLike, type StoryComment, type StoryView, type Plan,
  type ChatRequest, type BlockedUser, type SupportTicket,
  type InviteRequest, type InsertInviteRequest,
  friendPosts, friendPostReactions, friendPostComments, friendPollVotes, friendAnswers, friendPages, friendWaves, friendPasses, friendFree, chatPrefs, friendHi, boardPlans, boardPlanRequests,
  pushSubscriptions, deviceTokens, referrals, referralCodes, profileViewGrants, signupSources, shareEvents, dailyPicks, userActivityDaily,
} from "@shared/schema";
import { users } from "@shared/models/auth";
import { getStoryEventCard, type StoryEventCard } from "./event-seats";
import { coerceTraits, applyTraitSignals, forOthers } from "./personality";
import { isPeopleOnly } from "@shared/lounge";
import { localDayKey, userTimezone, checkGate } from "./gate";
import { privateCrownIds } from "./crown";
import { basicsAnswered, type ProfileDetails } from "@shared/profile-details";
import { ADVANCED_PREF_KEYS, effectivePrefs } from "@shared/match-prefs";
import { matchScoreExpr } from "./matching";
import type { PhotoRole } from "@shared/schema";
import { eq, or, and, ne, asc, desc, ilike, like, sql, count, gt, gte, lt, lte, inArray, notInArray, isNotNull, isNull, type SQL } from "drizzle-orm";
import { wantsLove } from "@shared/friends";

export class PhotoNotFoundError extends Error {
  constructor() { super("Photo not found"); }
}
export class PhotoTooSmallError extends Error {
  constructor(public role: string, public longEdge: number, public min: number) {
    super(`This is ${longEdge}px on the long edge — ${role}s need at least ${min}px`);
  }
}
const ROLE_MIN_LONG_EDGE: Record<string, number> = { cover: 1200, portrait: 800 };

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// Move `photo` into `role`, inside an open transaction: demote whoever currently
// holds that role, set the new role, and mirror the result into
// profiles.coverPhotoUrl / user_photos.isMainProfilePhoto so Discover, Matches
// and the rest keep rendering. No size check here — callers that represent an
// explicit user choice (setPhotoRole) do that first; auto-assignment on first
// upload skips it so a small photo still beats a blank card.
async function applyPhotoRoleTx(
  tx: Tx,
  userId: string,
  photo: UserPhoto,
  role: PhotoRole,
): Promise<{ displaced: { id: number; role: PhotoRole } | null }> {
  const prevRole = photo.role as PhotoRole;
  let displaced: { id: number; role: PhotoRole } | null = null;

  if (role === "cover" || role === "portrait") {
    const [current] = await tx
      .select()
      .from(userPhotos)
      .where(and(eq(userPhotos.userId, userId), eq(userPhotos.role, role)));
    if (current && current.id !== photo.id) {
      await tx.update(userPhotos).set({ role: "gallery" }).where(eq(userPhotos.id, current.id));
      displaced = { id: current.id, role };
    }
  }

  await tx.update(userPhotos).set({ role }).where(eq(userPhotos.id, photo.id));

  if (role === "cover") {
    await tx.update(profiles).set({ coverPhotoUrl: photo.photoUrl }).where(eq(profiles.userId, userId));
  } else if (prevRole === "cover") {
    await tx.update(profiles).set({ coverPhotoUrl: null }).where(eq(profiles.userId, userId));
  }
  if (role === "portrait") {
    await tx
      .update(userPhotos)
      .set({ isMainProfilePhoto: false })
      .where(and(eq(userPhotos.userId, userId), ne(userPhotos.id, photo.id)));
    await tx.update(userPhotos).set({ isMainProfilePhoto: true }).where(eq(userPhotos.id, photo.id));
  } else if (prevRole === "portrait") {
    await tx.update(userPhotos).set({ isMainProfilePhoto: false }).where(eq(userPhotos.id, photo.id));
  }

  return { displaced };
}

// Maps a profile's singular `gender` value to the plural `seekingGenders`
// value used in preferences, so discovery can filter one against the other.
const GENDER_TO_SEEKING: Record<string, string> = {
  woman: "women",
  man: "men",
  "non-binary": "non-binary",
};

export function genderMatchesSeeking(gender: string | null, seekingGenders: string[]): boolean {
  if (!gender) return false;
  const seekingValue = GENDER_TO_SEEKING[gender];
  return seekingValue ? seekingGenders.includes(seekingValue) : false;
}

// "everyone" is an explicit opt-in, not a stand-in for "no preference set" —
// an empty/missing seekingGenders is handled separately (and strictly) by
// callers, never treated as implicitly meaning everyone.
function seekingIncludesGender(seekingGenders: string[], gender: string | null): boolean {
  return seekingGenders.includes("everyone") || genderMatchesSeeking(gender, seekingGenders);
}

// Keyset cursor for Discover pagination. The "new" filter walks (createdAt,
// id) literally — it's an explicit ask for newest-first. Every other filter
// walks (sortKey, id) instead: sortKey is the per-request shuffled, tier-
// weighted rank (see sortKeyExpr below), not a stored column. Either way
// `id` (a serial PK) is the tiebreaker so two rows sharing an otherwise-equal
// key still sort and paginate deterministically.
export type DiscoverCursor = { createdAt: string; id: number } | { sortKey: number; id: number };

// A per-tier weight for how often a profile surfaces in someone else's
// Discover deck — higher tiers rank earlier more OFTEN, not always; nobody's
// guaranteed the top slot every session, or free users would never be seen.
// Implements the standard weighted-random-order trick: for U ~ Uniform(0,1),
// -ln(U)/weight is exponentially distributed with rate `weight`, so sorting
// by it ascending gives an expected rank inversely proportional to weight
// while still being genuinely random per viewer per load. hashtext() derives
// a stable-for-this-request "random" U from (candidate id, per-load seed),
// so re-fetching the same page mid-scroll can't reorder cards underneath a
// viewer, but a fresh Discover load (new seed) reshuffles.
const TIER_WEIGHT_SQL = sql`(CASE ${profiles.subscriptionTier} WHEN 'ember' THEN 4.0 WHEN 'flame' THEN 2.5 WHEN 'spark' THEN 1.5 ELSE 1.0 END)`;
function sortKeyExpr(seed: string, score?: SQL) {
  const rand01 = sql`((hashtext(${profiles.userId} || ${seed}) + 2147483648)::double precision / 4294967296.0)`;
  const weight = score ? sql`(${TIER_WEIGHT_SQL} * ${score})` : TIER_WEIGHT_SQL;
  return sql<number>`(-ln(GREATEST(${rand01}, 0.0000001)) / ${weight})`;
}

/** Distance to another member, measured from the middle of the roughly 1 km
 *  square they're in: asked from many made-up places, it still only ever
 *  points to that square, never to a door. */
function awayKm(fromLat: number, fromLng: number, theirLat: number, theirLng: number): number {
  const middle = (v: number) => (Math.floor(v * 100) + 0.5) / 100;
  return haversineKm(fromLat, fromLng, middle(theirLat), middle(theirLng));
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLng = (lng2 - lng1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export interface IStorage {
  getProfile(userId: string): Promise<Profile | undefined>;
  createProfile(profile: InsertProfile & { userId: string }): Promise<Profile>;
  updateProfile(userId: string, updates: Partial<InsertProfile>): Promise<Profile>;
  nudgePersonalityProfile(userId: string, signals: unknown): Promise<void>;
  getDiscoverableProfiles(
    excludeUserId: string,
    filter?: string,
    userLat?: number,
    userLng?: number,
    cursor?: DiscoverCursor | null,
    limit?: number,
    seed?: string,
  ): Promise<{ profiles: any[]; nextCursor: DiscoverCursor | null }>;
  getDiscoverExpandOptions(excludeUserId: string, userLat?: number, userLng?: number): Promise<{
    distance: { currentKm: number | null; options: { km: number; additionalCount: number }[] } | null;
    age: { currentMin: number | null; currentMax: number | null; options: { min: number; max: number; additionalCount: number }[] } | null;
  }>;
  getProfileWithUser(userId: string, viewerId?: string): Promise<any>;
  getPublicAnswers(userId: string, limit?: number): Promise<Array<{ questionId: number; question: string; answer: string }>>;
  getGroupsForUser(targetUserId: string, viewerUserId: string): Promise<Array<{ id: number; name: string; iconUrl: string | null; viewerIsMember: boolean; categoryTags: string[] | null }>>;

  recordDiscoverPass(userId: string, targetId: string): Promise<void>;
  undoDiscoverPass(userId: string, targetId: string): Promise<void>;
  createMatch(user1Id: string, user2Id: string): Promise<Match>;
  getMatches(userId: string): Promise<Match[]>;
  getMatch(id: number): Promise<Match | undefined>;
  updateMatchStatus(id: number, status: string): Promise<Match>;
  getMatchBetweenUsers(user1Id: string, user2Id: string): Promise<Match | undefined>;
  getActiveMatchBetweenUsers(user1Id: string, user2Id: string): Promise<Match | undefined>;
  getMatchesWithProfiles(userId: string): Promise<any[]>;
  softDeleteChat(matchId: number, userId: string): Promise<Match>;
  unmatch(matchId: number): Promise<Match>;
  getLastDirectMessage(matchId: number): Promise<DirectMessage | undefined>;
  getUnreadDirectMessageCount(matchId: number, userId: string): Promise<number>;
  markDirectMessagesRead(matchId: number, userId: string): Promise<void>;

  createInterview(requesterId: string, targetId: string): Promise<Interview>;
  getInterviewBetween(requesterId: string, targetId: string): Promise<Interview | undefined>;
  getInterviews(userId: string): Promise<Interview[]>;
  getInterview(id: number): Promise<Interview | undefined>;
  updateInterviewTranscript(id: number, transcript: string): Promise<Interview>;
  updateInterviewSummary(id: number, summary: string): Promise<Interview>;
  updateInterviewStatus(id: number, status: string): Promise<Interview>;
  getInterviewsWithProfiles(userId: string): Promise<any[]>;

  getGroups(): Promise<Group[]>;
  getGroup(id: number): Promise<Group | undefined>;
  createGroup(name: string, description: string, type: string): Promise<Group>;
  createGroupFull(data: { name: string; description: string; type: string; ownerId: string; iconUrl?: string; categoryTags?: string[]; privacyMode?: string; mediaEnabled?: boolean; stickersEnabled?: boolean; postingPermission?: string; inviteDirectJoinEnabled?: boolean; isOfficial?: boolean; locationLabel?: string }): Promise<Group>;
  updateGroup(id: number, updates: Partial<Group>): Promise<Group>;
  deleteGroup(id: number): Promise<void>;
  searchGroups(query: string): Promise<Group[]>;
  joinGroup(groupId: number, userId: string, nickname: string): Promise<GroupMember>;
  getGroupMembers(groupId: number): Promise<GroupMember[]>;
  getGroupMember(groupId: number, userId: string): Promise<GroupMember | undefined>;
  isGroupMember(groupId: number, userId: string): Promise<boolean>;
  updateGroupMemberRole(groupId: number, userId: string, role: string): Promise<GroupMember>;
  removeGroupMember(groupId: number, userId: string): Promise<void>;
  getGroupMessages(groupId: number, limit?: number, since?: Date): Promise<GroupMessage[]>;
  getLatestGroupMessage(groupId: number, since?: Date): Promise<GroupMessage | undefined>;
  getUnreadGroupMessageCount(groupId: number, since: Date | undefined, lastSeenMessageId: number | null): Promise<number>;
  getVisibleGroupMessages(groupId: number, userId: string, limit?: number, before?: number): Promise<GroupMessage[]>;
  getGroupMessage(messageId: number): Promise<GroupMessage | undefined>;
  sendGroupMessage(groupId: number, userId: string, nickname: string, content: string, opts?: { contentType?: string; mediaUrl?: string; replyToMessageId?: number }): Promise<GroupMessage>;
  deleteGroupMessage(messageId: number): Promise<GroupMessage>;
  deleteMessageForEveryone(messageId: number): Promise<GroupMessage>;
  createJoinRequest(groupId: number, userId: string): Promise<GroupJoinRequest>;
  getJoinRequests(groupId: number): Promise<GroupJoinRequest[]>;
  processJoinRequest(id: number, processedBy: string, status: string): Promise<GroupJoinRequest>;
  createInviteLink(groupId: number, createdBy: string, token: string, expiresAt?: Date): Promise<GroupInviteLink>;
  getInviteLink(token: string): Promise<GroupInviteLink | undefined>;
  revokeInviteLink(id: number, groupId: number): Promise<void>;
  deactivateGroupInviteLinks(groupId: number): Promise<void>;
  getGroupInviteLinks(groupId: number): Promise<GroupInviteLink[]>;
  getActiveGroupInviteLink(groupId: number): Promise<GroupInviteLink | undefined>;
  createModerationLog(data: { groupId: number; messageId?: number; userId: string; action: string; reason?: string; moderatedBy?: string }): Promise<GroupModerationLog>;

  createPoll(groupId: number, createdBy: string, question: string, options: string[], allowMultiple: boolean): Promise<{ poll: Poll; options: PollOption[]; message: GroupMessage }>;
  getPoll(pollId: number): Promise<{ poll: Poll; options: PollOption[]; votes: PollVote[] } | undefined>;
  votePoll(pollId: number, optionId: number, userId: string): Promise<PollVote>;
  removePollVote(pollId: number, optionId: number, userId: string): Promise<void>;
  getPollByMessageId(messageId: number): Promise<{ poll: Poll; options: PollOption[]; votes: PollVote[] } | undefined>;

  addReaction(messageId: number, userId: string, reaction: string): Promise<MessageReaction>;
  removeReaction(messageId: number, userId: string, reaction: string): Promise<void>;
  getReactions(messageId: number): Promise<MessageReaction[]>;
  getReactionsForMessages(messageIds: number[]): Promise<MessageReaction[]>;

  getMediaMessages(groupId: number): Promise<GroupMessage[]>;

  getDirectMessages(matchId: number, limit?: number): Promise<DirectMessage[]>;
  sendDirectMessage(matchId: number, senderId: string, content: string, extra?: Partial<typeof directMessages.$inferInsert>): Promise<DirectMessage>;
  getDirectMessage(messageId: number): Promise<DirectMessage | undefined>;
  deleteDirectMessageByAdmin(messageId: number): Promise<DirectMessage>;

  getUserPhotos(userId: string): Promise<UserPhoto[]>;
  addUserPhoto(userId: string, photoUrl: string, orderIndex: number, opts?: { isMain?: boolean; width?: number; height?: number; variants?: { w800?: string; w1600?: string } }): Promise<UserPhoto>;
  deleteUserPhoto(userId: string, id: number): Promise<UserPhoto | undefined>;
  reorderUserPhotos(userId: string, photoIds: number[]): Promise<void>;
  setPhotoRole(userId: string, photoId: number, role: PhotoRole): Promise<{ photoId: number; role: PhotoRole; displaced: { id: number; role: PhotoRole } | null }>;
  setPhotoFocal(userId: string, photoId: number, target: "cover" | "portrait", x: number, y: number): Promise<UserPhoto>;
  updateProfilePrompts(userId: string, prompts: { q: string; a: string }[]): Promise<Profile>;
  getProfileWeekStats(userId: string): Promise<{ twinTalks: number; readsOver80: number; meetsSet: number }>;

  addTwinMemory(userId: string, message: string, role: string): Promise<TwinMemoryEntry>;
  getTwinMemory(userId: string, limit?: number): Promise<TwinMemoryEntry[]>;
  updateTwinTrainingOptOut(userId: string, useForTraining: boolean): Promise<void>;

  createNotification(userId: string, type: string, title: string, body: string, url?: string): Promise<TwinNotification>;
  getNotifications(userId: string): Promise<TwinNotification[]>;
  markNotificationRead(id: number, userId: string): Promise<void>;
  markNotificationsReadForPath(userId: string, path: string): Promise<void>;
  getUnreadNotificationCount(userId: string): Promise<number>;

  createSubscription(userId: string, tier: string, stripeSubId?: string): Promise<Subscription>;
  getSubscription(userId: string): Promise<Subscription | undefined>;
  updateSubscription(id: number, updates: Partial<Subscription>): Promise<Subscription>;
  cancelSubscription(id: number): Promise<Subscription>;
  startTrialSubscription(userId: string): Promise<Subscription | undefined>;

  createPayment(userId: string, amount: number, currency: string, stripeChargeId?: string, subscriptionId?: number): Promise<Payment>;
  getPayments(userId: string): Promise<Payment[]>;

  getEntitlements(userId: string): Promise<Entitlement[]>;
  addEntitlement(userId: string, type: string, quantity: number, expiresAt?: Date): Promise<Entitlement>;
  useEntitlement(userId: string, type: string): Promise<boolean>;

  starMessage(messageId: number, userId: string, groupId: number): Promise<StarredMessage>;
  unstarMessage(messageId: number, userId: string): Promise<void>;
  getStarredMessages(groupId: number, userId: string): Promise<any[]>;
  isMessageStarred(messageId: number, userId: string): Promise<boolean>;

  getProfileCompletion(userId: string): Promise<{ score: number; tasks: { key: string; label: string; benefit: string; completed: boolean; weight: number }[] }>;
  updateProfileCompletionScore(userId: string, score: number): Promise<void>;

  getTwinProfileStructured(userId: string): Promise<TwinProfileStructured | undefined>;
  upsertTwinProfileStructured(userId: string, data: Partial<TwinProfileStructured>): Promise<TwinProfileStructured>;

  addTwinMemoryFact(userId: string, factText: string, source?: string, opts?: { sensitivity?: string[]; classified?: boolean }): Promise<TwinMemoryFact>;
  getTwinMemoryFacts(userId: string, limit?: number): Promise<TwinMemoryFact[]>;
  clearExpiredMemoryFacts(): Promise<void>;

  upsertTwinMemorySummary(userId: string, summaryText: string): Promise<TwinMemorySummaryEntry>;
  getTwinMemorySummary(userId: string): Promise<TwinMemorySummaryEntry | undefined>;

  getQuestions(): Promise<Question[]>;
  getQuestion(id: number): Promise<Question | undefined>;
  createQuestion(data: { text: string; category: string; answerType?: string; options?: any; isOnboardingQuestion?: boolean; weight?: number; orderIndex?: number }): Promise<Question>;
  getNextQuestion(userId: string): Promise<Question | undefined>;

  submitAnswer(userId: string, questionId: number, answerText?: string, selectedOptions?: any, ratingValue?: number, isPrivate?: boolean): Promise<UserAnswer>;
  getUserAnswers(userId: string): Promise<UserAnswer[]>;
  getUserAnswer(userId: string, questionId: number): Promise<UserAnswer | undefined>;

  recordQuestionAsked(userId: string, questionId: number): Promise<QuestionScheduleEntry>;
  skipQuestion(userId: string, questionId: number): Promise<QuestionScheduleEntry>;

  createAuditLog(userId: string | null, eventType: string, details?: any): Promise<AuditLog>;
  getAuditLogs(userId?: string, limit?: number): Promise<AuditLog[]>;

  createStory(userId: string, expiresAt: Date): Promise<Story>;
  getStory(id: number): Promise<Story | undefined>;
  getActiveStories(): Promise<any[]>;
  getUserStories(userId: string): Promise<Story[]>;
  deleteExpiredStories(): Promise<void>;
  addStoryMedia(storyId: number, type: string, url: string | null, caption?: string, textContent?: string, eventId?: number): Promise<StoryMedia>;
  deleteStory(id: number): Promise<void>;
  getStoryMedia(storyId: number): Promise<(StoryMedia & { event?: StoryEventCard | null })[]>;
  likeStory(storyId: number, userId: string): Promise<StoryLike>;
  unlikeStory(storyId: number, userId: string): Promise<void>;
  getStoryLikes(storyId: number): Promise<StoryLike[]>;
  addStoryComment(storyId: number, userId: string, text: string): Promise<StoryComment>;
  getStoryComments(storyId: number): Promise<StoryComment[]>;
  addStoryView(storyId: number, userId: string): Promise<StoryView>;
  getStoryViews(storyId: number): Promise<StoryView[]>;
  getStoryViewersDetailed(storyId: number, ownerId: string): Promise<{ count: number; viewers: any[] }>;
  getStoryLikersDetailed(storyId: number, ownerId: string): Promise<{ count: number; likers: any[] }>;
  getStoryRepliesForOwner(ownerId: string): Promise<any[]>;
  markStoryRepliesRead(userId: string): Promise<void>;

  getPlans(): Promise<Plan[]>;
  getPlan(id: number): Promise<Plan | undefined>;
  createPlan(data: { name: string; durationDays: number; priceUsd: string; weeklyEquivalent?: string; isBestValue?: boolean; features?: string[]; stripePriceId?: string }): Promise<Plan>;
  updatePlan(id: number, updates: Partial<Plan>): Promise<Plan>;


  updateGroupMemberMute(groupId: number, userId: string, isMuted: boolean): Promise<GroupMember>;
  syncGroupNicknameForAllMemberships(userId: string, nickname: string): Promise<void>;
  markGroupMessagesSeen(groupId: number, userId: string, messageId: number): Promise<void>;
  getGroupMessageReadInfo(
    groupId: number,
    messageId: number,
    excludeUserId: string,
  ): Promise<{ readCount: number; totalCount: number; readerNames: string[] }>;
  isGroupNicknameTaken(nickname: string): Promise<boolean>;
  isGroupNicknameTakenByOther(nickname: string, currentUserId: string): Promise<boolean>;
  suggestAvailableGroupNicknames(base: string, count?: number): Promise<string[]>;

  createChatRequest(requesterId: string, targetId: string, groupId: number, expiresAt: Date): Promise<ChatRequest>;
  getChatRequest(id: number): Promise<ChatRequest | undefined>;
  getChatRequests(userId: string): Promise<ChatRequest[]>;
  updateChatRequestStatus(id: number, status: string): Promise<ChatRequest>;

  searchUsers(query: string, excludeUserId: string): Promise<any[]>;

  blockUser(blockerId: string, blockedId: string): Promise<BlockedUser>;
  unblockUser(blockerId: string, blockedId: string): Promise<void>;
  getBlockedUsers(blockerId: string): Promise<BlockedUser[]>;
  isBlocked(blockerId: string, blockedId: string): Promise<boolean>;

  deleteAllTwinMemoryFacts(userId: string): Promise<void>;
  clearTwinMemorySummary(userId: string): Promise<void>;

  createSupportTicket(userId: string, subject: string, message: string): Promise<SupportTicket>;

  createInviteRequest(data: InsertInviteRequest): Promise<InviteRequest>;

  incrementDailyLikes(userId: string): Promise<number>;
  getDailyLikeCount(userId: string): Promise<number>;

  deleteAllUserData(userId: string): Promise<void>;

  seedDemoData(): Promise<void>;
}

export class DatabaseStorage implements IStorage {
  async getProfile(userId: string): Promise<Profile | undefined> {
    const [profile] = await db.select().from(profiles).where(eq(profiles.userId, userId));
    return profile;
  }

  async createProfile(profile: InsertProfile & { userId: string }): Promise<Profile> {
    const [newProfile] = await db.insert(profiles).values(profile).returning();
    return newProfile;
  }

  async updateProfile(userId: string, updates: Partial<InsertProfile>): Promise<Profile> {
    // Nothing left to change (e.g. a save that only carried server-owned
    // fields, which the routes strip): hand back the profile as it is.
    if (Object.values(updates ?? {}).every((v) => v === undefined)) {
      const [current] = await db.select().from(profiles).where(eq(profiles.userId, userId));
      return current;
    }
    const [updated] = await db.update(profiles)
      .set(updates)
      .where(eq(profiles.userId, userId))
      .returning();
    return updated;
  }

  // Applies small trait-signal nudges from a real twin-chat exchange on top
  // of whatever Big Five baseline already exists — a no-op if there's no
  // baseline yet (chat alone never invents one; see server/personality.ts).
  async nudgePersonalityProfile(userId: string, signals: unknown): Promise<void> {
    const [row] = await db.select({ personalityProfile: profiles.personalityProfile }).from(profiles).where(eq(profiles.userId, userId));
    const current = coerceTraits(row?.personalityProfile);
    if (!current) return;
    const next = applyTraitSignals(current, signals);
    if (!next) return;
    await db.update(profiles).set({ personalityProfile: next }).where(eq(profiles.userId, userId));
  }

  // The photo a card / avatar should show, resolved so a missing role can never
  // blank it out: role 'cover' -> role 'portrait' -> lowest orderIndex ->
  // whatever coverPhotoUrl already held -> users.profileImageUrl.
  //
  // user_photos is only consulted for PUBLIC profiles — a private profile keeps
  // exactly the coverPhotoUrl column it already had, so its hidden gallery is
  // never exposed through this path.
  async resolveProfilePhotos(
    entries: Array<{ userId: string; isPublic: boolean | null; coverPhotoUrl: string | null; profileImageUrl: string | null }>,
  ): Promise<Map<string, string | null>> {
    const out = new Map<string, string | null>();
    const publicIds = entries.filter((e) => e.isPublic).map((e) => e.userId);
    const rows = publicIds.length
      ? await db
          .select({
            userId: userPhotos.userId,
            role: userPhotos.role,
            photoUrl: userPhotos.photoUrl,
          })
          .from(userPhotos)
          .where(inArray(userPhotos.userId, publicIds))
          .orderBy(asc(userPhotos.orderIndex))
      : [];
    const byUser = new Map<string, typeof rows>();
    for (const r of rows) {
      if (!byUser.has(r.userId)) byUser.set(r.userId, []);
      byUser.get(r.userId)!.push(r);
    }
    for (const e of entries) {
      const photos = byUser.get(e.userId) ?? [];
      const cover = photos.find((p) => p.role === "cover")?.photoUrl;
      const portrait = photos.find((p) => p.role === "portrait")?.photoUrl;
      const firstByOrder = photos[0]?.photoUrl; // rows already ordered by orderIndex asc
      out.set(e.userId, cover ?? portrait ?? firstByOrder ?? e.coverPhotoUrl ?? e.profileImageUrl ?? null);
    }
    return out;
  }

  async getDiscoverableProfiles(
    excludeUserId: string,
    filter?: string,
    userLat?: number,
    userLng?: number,
    cursor?: DiscoverCursor | null,
    limit: number = 25,
    seed: string = "",
    opts: { onlyUserIds?: string[] } = {},
  ): Promise<{ profiles: any[]; nextCursor: DiscoverCursor | null }> {
    const thirtyMinutesAgo = new Date(Date.now() - 30 * 60 * 1000);
    // Falls back to the requester's own id when the client sends no seed —
    // still gives a real (if unchanging-until-a-seed-shows-up) shuffle rather
    // than erroring, but every real Discover load is expected to pass one.
    const shuffleSeed = seed || excludeUserId;

    const requesterProfile = await this.getProfile(excludeUserId);
    const maxDistanceKm = requesterProfile?.maxDistanceKm ?? null;
    const ageMin = requesterProfile?.ageMinPreference ?? null;
    const ageMax = requesterProfile?.ageMaxPreference ?? null;
    const requesterGender = requesterProfile?.gender ?? null;
    const requesterSeekingGenders = (requesterProfile?.seekingGenders ?? []) as string[];

    // Matching is reciprocal and requires both sides to have stated a gender
    // and a non-empty seekingGenders — a requester with no preferences set
    // can't have candidates matched against them, so they get an empty feed
    // rather than being shown everyone.
    if (!requesterGender || requesterSeekingGenders.length === 0) {
      return { profiles: [], nextCursor: null };
    }
    // Here for friends only: the dating deck stays empty (Part O). Their
    // deck is /friends.
    if (!wantsLove(requesterProfile?.lookingFor)) {
      return { profiles: [], nextCursor: null };
    }

    const blockedByRequester = await db.select({ blockedId: blockedUsers.blockedId })
      .from(blockedUsers)
      .where(eq(blockedUsers.blockerId, excludeUserId));
    const blockedOfRequester = await db.select({ blockerId: blockedUsers.blockerId })
      .from(blockedUsers)
      .where(eq(blockedUsers.blockedId, excludeUserId));

    // Anyone already evaluated (liked, matched, rejected, or unmatched) never
    // reappears in the feed — a matches row between the pair means the
    // requester has already been shown this candidate and acted on them.
    const evaluatedMatches = await db.select({ user1Id: matches.user1Id, user2Id: matches.user2Id, status: matches.status, isSuper: matches.isSuper })
      .from(matches)
      .where(or(eq(matches.user1Id, excludeUserId), eq(matches.user2Id, excludeUserId)));

    // Same idea for an explicit "not interested" — kept in its own table
    // (not a `matches` row) so a pass can never leak into a match list, a
    // chat thread, or the incoming-likes page the way reusing `matches`
    // with a new status would.
    const passed = await db.select({ targetId: discoverPasses.targetId })
      .from(discoverPasses)
      .where(eq(discoverPasses.userId, excludeUserId));

    // Crown members in private mode are seen only by people they've liked:
    // they never enter the regular pool. Someone they liked still gets them
    // through the pending-liker path below, like any other liker.
    const privateCrown = await privateCrownIds();

    const excludedIds = new Set([
      excludeUserId,
      ...blockedByRequester.map(r => r.blockedId),
      ...blockedOfRequester.map(r => r.blockerId),
      ...evaluatedMatches.map(m => m.user1Id === excludeUserId ? m.user2Id : m.user1Id),
      ...passed.map(p => p.targetId),
      ...privateCrown,
    ]);

    // People who already liked the requester and are still waiting on an
    // answer. They're excluded from the paged query above like any other
    // evaluated pair, then dealt back into the first page below — without
    // this, a like made someone vanish from the other person's deck for good,
    // and on Free (where the Likes page only shows a count) there was no way
    // left to ever like them back, so two Free members could never match.
    const blockedOrPassed = new Set([
      ...blockedByRequester.map(r => r.blockedId),
      ...blockedOfRequester.map(r => r.blockerId),
      ...passed.map(p => p.targetId),
    ]);
    const pendingLikerIds = Array.from(new Set(
      evaluatedMatches
        .filter(m => m.status === "pending" && m.user2Id === excludeUserId && !blockedOrPassed.has(m.user1Id))
        .map(m => m.user1Id),
    ));
    // Super likes (server/discover-perks.ts): they paid for "they see you
    // first", so they go to the very front, marked as a super like.
    const superLikerIds = new Set(
      evaluatedMatches
        .filter(m => m.isSuper && m.status === "pending" && m.user2Id === excludeUserId)
        .map(m => m.user1Id),
    );

    // Their filters and dealbreakers (shared/match-prefs.ts). Hard ones join
    // baseCondition, so a pending liker who breaks one stays out too.
    const advanced = (await checkGate(excludeUserId, "advanced_filters")).ok;
    const prefs = effectivePrefs(requesterProfile?.matchPrefs, advanced);
    const hardPrefs = [
      prefs.verifiedOnly ? eq(profiles.isVerified, true) : undefined,
      prefs.hasPhotos
        ? sql`(${profiles.coverPhotoUrl} is not null or exists (select 1 from ${userPhotos} where ${userPhotos.userId} = ${profiles.userId}))`
        : undefined,
      ...ADVANCED_PREF_KEYS.map((k) => {
        const p = prefs[k];
        if (!p?.must || p.values.length === 0) return undefined;
        return sql`(${profiles.details} ->> ${k}) in (${sql.join(p.values.map((v) => sql`${v}`), sql`, `)})`;
      }),
    ];

    const baseCondition = and(
      ne(profiles.userId, excludeUserId),
      eq(profiles.onboardingCompleted, true),
      eq(profiles.isPublic, true),
      eq(profiles.moderationStatus, "active"),
      isNotNull(profiles.gender),
      isNotNull(profiles.seekingGenders),
      // Someone here for friends only is never in a dating deck.
      sql`coalesce(${profiles.lookingFor}, 'love') <> 'friends'`,
      ...hardPrefs,
    );

    // excludedIds (blocked/evaluated/passed) is small relative to the whole
    // table for most users, but for someone who's been on the app a long
    // time it can be sizeable — pushing it into SQL (rather than filtering
    // rows out after fetching them, like the age/gender/distance checks
    // below still do) keeps a returning power user's query from scanning
    // rows it already knows it'll throw away.
    const excludedArray = Array.from(excludedIds);
    // onlyUserIds narrows the same pool to a few people (Crown Spotlight
    // asks "which of these would this viewer's deck show at all?"), so every
    // rule here still applies to them.
    if (opts.onlyUserIds && opts.onlyUserIds.length === 0) return { profiles: [], nextCursor: null };
    const filterCondition = and(
      filter === "online" ? and(baseCondition, gt(profiles.locationUpdatedAt, thirtyMinutesAgo)) : baseCondition,
      excludedArray.length > 0 ? notInArray(profiles.userId, excludedArray) : undefined,
      opts.onlyUserIds ? inArray(profiles.userId, opts.onlyUserIds) : undefined,
    );

    // "new" is a literal, explicit ask for newest-first — never shuffled or
    // tier-weighted, since someone choosing it wants to see genuinely new
    // signups. Every other filter uses the shuffled, tier-weighted sortKey.
    const useShuffle = filter !== "new";
    const ascending = useShuffle; // sortKey sorts ascending (smaller wins); createdAt-desc is the only descending path
    const sortKey = sortKeyExpr(shuffleSeed, matchScoreExpr(requesterProfile, prefs));

    // Age/gender-reciprocity/distance can't be pushed into SQL as cleanly
    // (distance needs the haversine math below; gender reciprocity needs to
    // check both sides' arrays), so a batch can come back with fewer usable
    // candidates than its raw row count — the loop below keeps pulling
    // batches, walking the same keyset forward, until it has a full page or
    // genuinely runs out of rows. `id` (a serial PK) is the tiebreaker so two
    // rows sharing an otherwise-equal key still sort and paginate
    // deterministically.
    const candidateFields = {
    id: profiles.id,
    userId: profiles.userId,
    displayName: profiles.displayName,
    bio: profiles.bio,
    aboutMe: profiles.aboutMe,
    age: profiles.age,
    gender: profiles.gender,
    seekingGenders: profiles.seekingGenders,
    location: profiles.location,
    personalityProfile: profiles.personalityProfile,
    twinPersona: profiles.twinPersona,
    prompts: profiles.prompts,
    details: profiles.details,
    isVerified: profiles.isVerified,
    onboardingCompleted: profiles.onboardingCompleted,
    isPublic: profiles.isPublic,
    createdAt: profiles.createdAt,
    sortKey,
    _lat: profiles.locationLat,
    _lng: profiles.locationLng,
    locationName: profiles.locationName,
    locationUpdatedAt: profiles.locationUpdatedAt,
    showDistance: profiles.showDistance,
    coverPhotoUrl: profiles.coverPhotoUrl,
    _diaspora: sql<boolean>`coalesce((${profiles.matchPrefs} ->> 'diasporaMode') = 'true', false)`,
    user: {
      id: users.id,
      firstName: users.firstName,
      lastName: users.lastName,
      profileImageUrl: users.profileImageUrl,
    }
  };

    // Diaspora mode: the distance limit is skipped only for the people each
    // side opted into. Abroad with it on: everyone at home. At home and open
    // to diaspora: people abroad who turned diaspora mode on.
    const myBase = (requesterProfile?.details as ProfileDetails | null)?.base;
    const seeHome = !!prefs.diasporaMode && myBase === "diaspora";
    const seeAbroad = !!prefs.openToDiaspora && myBase !== "diaspora";
    const farIsFine = (row: any, theirMode: boolean) => {
      const theirBase = (row.details as ProfileDetails | null)?.base;
      return (seeHome && theirBase !== "diaspora") || (seeAbroad && theirBase === "diaspora" && theirMode);
    };

    const shapeRows = (rows: any[]) => rows
      .filter(row => {
        if (ageMin !== null && row.age !== null && row.age < ageMin) return false;
        if (ageMax !== null && row.age !== null && row.age > ageMax) return false;
        return true;
      })
      .filter(row => {
        // Strict, reciprocal gender matching. A candidate missing either half
        // of its own preferences is excluded outright (never treated as
        // "open to anyone"); otherwise both directions must independently
        // match — the candidate's gender against what the requester is
        // seeking, and the requester's gender against what the candidate is
        // seeking — so a match is never one-sided (e.g. a man seeking women
        // only shows up to women who are themselves seeking men).
        const candidateSeekingGenders = (row.seekingGenders ?? []) as string[];
        if (!row.gender || candidateSeekingGenders.length === 0) return false;
        if (!seekingIncludesGender(requesterSeekingGenders, row.gender)) return false;
        if (!seekingIncludesGender(candidateSeekingGenders, requesterGender)) return false;
        return true;
      })
      .map(({ _lat, _lng, _diaspora, seekingGenders: _candidateSeeking, ...rest }) => {
        if (!rest.showDistance) {
          return { ...rest, locationName: null, locationUpdatedAt: null, distanceKm: null, isNearbyNow: false };
        }
        const pLat = _lat ? parseFloat(String(_lat)) : null;
        const pLng = _lng ? parseFloat(String(_lng)) : null;
        const rawDistanceKm = (userLat !== undefined && userLng !== undefined && pLat !== null && pLng !== null)
          ? awayKm(userLat, userLng, pLat, pLng)
          : null;
        if (maxDistanceKm !== null && rawDistanceKm !== null && rawDistanceKm > maxDistanceKm && !farIsFine(rest, !!_diaspora)) return null;
        const isNearby = rest.locationUpdatedAt
          ? Date.now() - new Date(rest.locationUpdatedAt).getTime() < 30 * 60 * 1000
          : false;
        // Only the rounded distance and coarse location leave this function —
        // _lat/_lng (raw GPS) are destructured out above and never reach the
        // returned object.
        const distanceKm = rawDistanceKm !== null ? Math.round(rawDistanceKm) : null;
        return { ...rest, distanceKm, isNearbyNow: isNearby };
      })
      .filter((row): row is NonNullable<typeof row> => row !== null);

    const BATCH_SIZE = Math.max(limit * 2, 40);
    const MAX_BATCHES = 25; // ~1000 rows/request cap — a safety valve, not a normal case
    let cur: DiscoverCursor | null = cursor ?? null;
    let exhausted = false;
    const shapedAccum: any[] = [];

    for (let i = 0; i < MAX_BATCHES && shapedAccum.length < limit && !exhausted; i++) {
      const cursorClause = cur
        ? useShuffle && "sortKey" in cur
          ? or(sql`${sortKey} > ${cur.sortKey}`, and(sql`${sortKey} = ${cur.sortKey}`, gt(profiles.id, cur.id)))
          : !useShuffle && "createdAt" in cur
            ? or(lt(profiles.createdAt, new Date(cur.createdAt)), and(eq(profiles.createdAt, new Date(cur.createdAt)), lt(profiles.id, cur.id)))
            : undefined
        : undefined;

      const rawBatch = await db
        .select(candidateFields)
        .from(profiles)
        .innerJoin(users, eq(profiles.userId, users.id))
        .where(cursorClause ? and(filterCondition, cursorClause) : filterCondition)
        .orderBy(useShuffle ? asc(sortKey) : desc(profiles.createdAt), useShuffle ? asc(profiles.id) : desc(profiles.id))
        .limit(BATCH_SIZE);

      if (rawBatch.length === 0) { exhausted = true; break; }
      if (rawBatch.length < BATCH_SIZE) exhausted = true;
      const lastRaw = rawBatch[rawBatch.length - 1];
      cur = useShuffle ? { sortKey: lastRaw.sortKey, id: lastRaw.id } : { createdAt: lastRaw.createdAt!.toISOString(), id: lastRaw.id };

      const shapedBatch = shapeRows(rawBatch);

      shapedAccum.push(...shapedBatch);
    }

    // A batch can push shapedAccum past `limit` in one jump (post-filter
    // survivors aren't examined one row at a time) — trim to the page size
    // and point the cursor at the last row actually returned, not the last
    // row fetched, so the next request re-examines (cheaply — filtering is
    // deterministic) whatever was fetched-but-not-yet-sent instead of
    // skipping it.
    const cursorFor = (row: any): DiscoverCursor =>
      useShuffle ? { sortKey: row.sortKey, id: row.id } : { createdAt: (row.createdAt as Date).toISOString(), id: row.id };

    let page = shapedAccum;
    let nextCursor: DiscoverCursor | null = null;
    if (shapedAccum.length > limit) {
      page = shapedAccum.slice(0, limit);
      nextCursor = cursorFor(page[page.length - 1]);
    } else if (shapedAccum.length === limit && !exhausted) {
      nextCursor = cursorFor(shapedAccum[shapedAccum.length - 1]);
    }

    // First page only: deal pending likers back in (see pendingLikerIds), up
    // to 5, a few cards apart and never as the very first card. Same
    // eligibility rules as everyone else — a liker outside the requester's
    // age/distance/gender settings stays out. The cursor above still points
    // into the regular shuffled pool, so later pages are unaffected.
    if (!cursor && !opts.onlyUserIds && pendingLikerIds.length > 0) {
      const likerRows = await db
        .select(candidateFields)
        .from(profiles)
        .innerJoin(users, eq(profiles.userId, users.id))
        .where(and(
          filter === "online" ? and(baseCondition, gt(profiles.locationUpdatedAt, thirtyMinutesAgo)) : baseCondition,
          inArray(profiles.userId, pendingLikerIds),
        ))
        .orderBy(asc(sortKey), asc(profiles.id));
      const shaped = shapeRows(likerRows);
      const supers = shaped.filter((r) => superLikerIds.has(r.userId)).slice(0, 5).map((r) => ({ ...r, superLiked: true }));
      const likers = shaped.filter((r) => !superLikerIds.has(r.userId)).slice(0, 5);
      if (likers.length > 0 || supers.length > 0) {
        page = [...page];
        let pos = 1;
        for (const liker of likers) {
          page.splice(Math.min(pos, page.length), 0, liker);
          pos += 2 + (liker.id % 2);
        }
        page.unshift(...supers);
      }
    }

    // Attach everything the card is allowed to show — only for this page's
    // ids, not the whole eligible population, which is what actually made
    // this endpoint's cost scale with total users instead of page size.
    const ids = page.map((r) => r.userId);
    const [galleries, answersByUser, interestsByUser] = await Promise.all([
      this.getPublicGalleries(ids),
      this.getPublicAnswersForUsers(ids, 3),
      this.getInterestsForUsers(ids),
    ]);
    const profilesOut = page.map((r) => {
      const photos = galleries.get(r.userId) ?? [];
      const lead =
        photos.find((p) => p.role === "cover") ?? photos.find((p) => p.role === "portrait") ?? photos[0];
      return {
        ...r,
        // A profile can reach here with displayName still null — Google
        // sign-in seeds users.firstName from the Google account, but
        // nothing sets profiles.displayName until the person happens to
        // edit it in Settings. A card with a blank name is never
        // acceptable, so fall back to the account's own first name.
        displayName: r.displayName || r.user?.firstName || "Someone",
        // w800, not w1600 — this field backs the story-ring thumbnail (44px)
        // and the "Next up" fan cards (132px wide), both far smaller than a
        // 1600px image; the full photos[] array (used by the main card and
        // the lightbox) already carries its own w1600 separately.
        coverPhotoUrl: lead?.w800 ?? lead?.w1600 ?? lead?.url ?? r.coverPhotoUrl ?? r.user?.profileImageUrl ?? null,
        photos,
        answers: answersByUser.get(r.userId) ?? [],
        interests: interestsByUser.get(r.userId) ?? [],
      };
    });
    return { profiles: profilesOut, nextCursor };
  }

  // "You're out of people — want to see further/wider?" support. Reuses the
  // same eligibility rules as getDiscoverableProfiles (excluded ids, active/
  // onboarded/public, reciprocal gender) but skips its batched pagination —
  // the eligible pool is small enough at this app's scale to just pull once
  // and count in memory, which is far simpler than re-deriving these same
  // counts through SQL distance math for a feature that's only ever shown
  // once someone's actually run the deck dry.
  async getDiscoverExpandOptions(excludeUserId: string, userLat?: number, userLng?: number): Promise<{
    distance: { currentKm: number | null; options: { km: number; additionalCount: number }[] } | null;
    age: { currentMin: number | null; currentMax: number | null; options: { min: number; max: number; additionalCount: number }[] } | null;
  }> {
    const requesterProfile = await this.getProfile(excludeUserId);
    if (!requesterProfile?.gender || !(requesterProfile.seekingGenders as string[] | null)?.length) {
      return { distance: null, age: null };
    }
    const requesterGender = requesterProfile.gender;
    const requesterSeekingGenders = requesterProfile.seekingGenders as string[];
    const maxDistanceKm = requesterProfile.maxDistanceKm ?? null;
    const ageMin = requesterProfile.ageMinPreference ?? null;
    const ageMax = requesterProfile.ageMaxPreference ?? null;

    const [blockedByRequester, blockedOfRequester, evaluatedMatches, passed] = await Promise.all([
      db.select({ blockedId: blockedUsers.blockedId }).from(blockedUsers).where(eq(blockedUsers.blockerId, excludeUserId)),
      db.select({ blockerId: blockedUsers.blockerId }).from(blockedUsers).where(eq(blockedUsers.blockedId, excludeUserId)),
      db.select({ user1Id: matches.user1Id, user2Id: matches.user2Id }).from(matches).where(or(eq(matches.user1Id, excludeUserId), eq(matches.user2Id, excludeUserId))),
      db.select({ targetId: discoverPasses.targetId }).from(discoverPasses).where(eq(discoverPasses.userId, excludeUserId)),
    ]);
    const excludedIds = new Set([
      excludeUserId,
      ...blockedByRequester.map((r) => r.blockedId),
      ...blockedOfRequester.map((r) => r.blockerId),
      ...evaluatedMatches.map((m) => (m.user1Id === excludeUserId ? m.user2Id : m.user1Id)),
      ...passed.map((p) => p.targetId),
    ]);
    const excludedArray = Array.from(excludedIds);

    const rows = await db
      .select({
        userId: profiles.userId,
        age: profiles.age,
        gender: profiles.gender,
        seekingGenders: profiles.seekingGenders,
        _lat: profiles.locationLat,
        _lng: profiles.locationLng,
        showDistance: profiles.showDistance,
      })
      .from(profiles)
      .where(
        and(
          ne(profiles.userId, excludeUserId),
          eq(profiles.onboardingCompleted, true),
          eq(profiles.isPublic, true),
          eq(profiles.moderationStatus, "active"),
          isNotNull(profiles.gender),
          isNotNull(profiles.seekingGenders),
          sql`coalesce(${profiles.lookingFor}, 'love') <> 'friends'`,
          excludedArray.length > 0 ? notInArray(profiles.userId, excludedArray) : undefined,
        ),
      );

    const candidates = rows
      .filter((row) => {
        const candidateSeekingGenders = (row.seekingGenders ?? []) as string[];
        if (!row.gender || candidateSeekingGenders.length === 0) return false;
        if (!seekingIncludesGender(requesterSeekingGenders, row.gender)) return false;
        if (!seekingIncludesGender(candidateSeekingGenders, requesterGender)) return false;
        return true;
      })
      .map((row) => {
        let distanceKm: number | null = null;
        if (row.showDistance && userLat !== undefined && userLng !== undefined && row._lat && row._lng) {
          distanceKm = awayKm(userLat, userLng, parseFloat(String(row._lat)), parseFloat(String(row._lng)));
        }
        return { age: row.age, distanceKm };
      });

    const passesAge = (c: { age: number | null }, min: number | null, max: number | null) => {
      if (min !== null && c.age !== null && c.age < min) return false;
      if (max !== null && c.age !== null && c.age > max) return false;
      return true;
    };
    const passesDistance = (c: { distanceKm: number | null }, km: number | null) =>
      km === null || c.distanceKm === null || c.distanceKm <= km;
    const passesCurrent = (c: { age: number | null; distanceKm: number | null }) =>
      passesAge(c, ageMin, ageMax) && passesDistance(c, maxDistanceKm);
    const currentCount = candidates.filter(passesCurrent).length;

    let distance: { currentKm: number | null; options: { km: number; additionalCount: number }[] } | null = null;
    if (maxDistanceKm !== null) {
      const steps = [maxDistanceKm + 30, maxDistanceKm + 80];
      const options = steps
        .map((km) => ({
          km,
          count: candidates.filter((c) => passesAge(c, ageMin, ageMax) && passesDistance(c, km)).length,
        }))
        // Only offer a step that would actually show more people than today.
        .filter((o) => o.count > currentCount)
        .map((o) => ({ km: o.km, additionalCount: o.count - currentCount }));
      if (options.length > 0) distance = { currentKm: maxDistanceKm, options };
    }

    let age: { currentMin: number | null; currentMax: number | null; options: { min: number; max: number; additionalCount: number }[] } | null = null;
    if (ageMin !== null || ageMax !== null) {
      const bumps = [5, 10];
      const options = bumps
        .map((b) => {
          const min = ageMin !== null ? Math.max(18, ageMin - b) : null;
          const max = ageMax !== null ? ageMax + b : null;
          const count = candidates.filter((c) => passesAge(c, min, max) && passesDistance(c, maxDistanceKm)).length;
          return { min: min ?? 18, max: max ?? 99, count };
        })
        .filter((o) => o.count > currentCount)
        .map((o) => ({ min: o.min, max: o.max, additionalCount: o.count - currentCount }));
      if (options.length > 0) age = { currentMin: ageMin, currentMax: ageMax, options };
    }

    return { distance, age };
  }

  // Full ordered photo arrays for the Discover gallery — cover, then portrait,
  // then gallery by orderIndex — for PUBLIC profiles only (private -> absent).
  async getPublicGalleries(userIds: string[]): Promise<
    Map<string, Array<{
      id: number; url: string; w800: string | null; w1600: string | null;
      role: string; orderIndex: number; width: number | null; height: number | null;
      focalX: number; focalY: number;
    }>>
  > {
    const out = new Map<string, any[]>();
    if (userIds.length === 0) return out as any;
    const pubRows = await db
      .select({ userId: profiles.userId })
      .from(profiles)
      .where(and(inArray(profiles.userId, userIds), eq(profiles.isPublic, true)));
    const pub = pubRows.map((r) => r.userId);
    if (pub.length === 0) return out as any;
    const rows = await db.select().from(userPhotos).where(inArray(userPhotos.userId, pub));
    const rank = (role: string) => (role === "cover" ? 0 : role === "portrait" ? 1 : 2);
    for (const uid of pub) {
      const mine = rows
        .filter((r) => r.userId === uid)
        .sort((a, b) => rank(a.role) - rank(b.role) || a.orderIndex - b.orderIndex)
        .map((r) => {
          const v = (r.variants ?? {}) as { w800?: string; w1600?: string };
          const isCover = r.role === "cover";
          return {
            id: r.id,
            url: r.photoUrl,
            w800: v.w800 ?? null,
            w1600: v.w1600 ?? null,
            role: r.role,
            orderIndex: r.orderIndex,
            width: r.width ?? null,
            height: r.height ?? null,
            focalX: isCover ? r.coverFocalX : r.portraitFocalX,
            focalY: isCover ? r.coverFocalY : r.portraitFocalY,
          };
        });
      out.set(uid, mine);
    }
    return out as any;
  }

  // Public soul-mapping answers (isPrivate = false), newest first, capped per
  // user. Batched for the Discover feed.
  async getPublicAnswersForUsers(
    userIds: string[],
    perUser = 3,
  ): Promise<Map<string, Array<{ question: string; answer: string }>>> {
    const out = new Map<string, Array<{ question: string; answer: string }>>();
    if (userIds.length === 0) return out;
    const rows = await db
      .select({
        userId: userAnswers.userId,
        question: questions.text,
        answer: userAnswers.answerText,
      })
      .from(userAnswers)
      .innerJoin(questions, eq(userAnswers.questionId, questions.id))
      .where(and(inArray(userAnswers.userId, userIds), eq(userAnswers.isPrivate, false)))
      .orderBy(desc(userAnswers.answeredAt));
    for (const r of rows) {
      if (typeof r.answer !== "string" || !r.answer.trim()) continue;
      const list = out.get(r.userId) ?? [];
      if (list.length >= perUser) continue;
      list.push({ question: r.question, answer: r.answer.trim() });
      out.set(r.userId, list);
    }
    return out;
  }

  // Interest tags from the structured twin profile. No privacy flag of their
  // own — gated by the profile being public, which the caller guarantees.
  async getInterestsForUsers(userIds: string[]): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>();
    if (userIds.length === 0) return out;
    const rows = await db
      .select({ userId: twinProfilesStructured.userId, interests: twinProfilesStructured.interests })
      .from(twinProfilesStructured)
      .where(inArray(twinProfilesStructured.userId, userIds));
    for (const r of rows) {
      const list = (r.interests ?? []).filter(
        (s): s is string => typeof s === "string" && s.trim().length > 0,
      );
      if (list.length) out.set(r.userId, list.slice(0, 8));
    }
    return out;
  }


  // viewerId is who's asking, so we can hand back a computed distanceKm
  // instead of raw coordinates. Raw locationLat/locationLng NEVER leave this
  // function — they're read into _lat/_lng below purely to compute the
  // distance server-side, then dropped before the object is returned.
  async getProfileWithUser(userId: string, viewerId?: string): Promise<any> {
    const [result] = await db
      .select({
        id: profiles.id,
        userId: profiles.userId,
        displayName: profiles.displayName,
        bio: profiles.bio,
        aboutMe: profiles.aboutMe,
        age: profiles.age,
        gender: profiles.gender,
        location: profiles.location,
        locationName: profiles.locationName,
        _lat: profiles.locationLat,
        _lng: profiles.locationLng,
        showDistance: profiles.showDistance,
        personalityProfile: profiles.personalityProfile,
        twinPersona: profiles.twinPersona,
        prompts: profiles.prompts,
        details: profiles.details,
        coverPhotoUrl: profiles.coverPhotoUrl,
        isVerified: profiles.isVerified,
        verificationStatus: profiles.verificationStatus,
        subscriptionTier: profiles.subscriptionTier,
        onboardingCompleted: profiles.onboardingCompleted,
        isPublic: profiles.isPublic,
        createdAt: profiles.createdAt,
        user: {
          id: users.id,
          firstName: users.firstName,
          profileImageUrl: users.profileImageUrl,
        }
      })
      .from(profiles)
      .innerJoin(users, eq(profiles.userId, users.id))
      .where(eq(profiles.userId, userId));
    if (!result) return result;

    const { _lat, _lng, showDistance, ...rest } = result;
    let distanceKm: number | null = null;
    if (showDistance && viewerId && viewerId !== userId) {
      const pLat = _lat ? parseFloat(String(_lat)) : null;
      const pLng = _lng ? parseFloat(String(_lng)) : null;
      const viewer = await this.getProfile(viewerId);
      const vLat = viewer?.locationLat ? parseFloat(String(viewer.locationLat)) : null;
      const vLng = viewer?.locationLng ? parseFloat(String(viewer.locationLng)) : null;
      if (pLat !== null && pLng !== null && vLat !== null && vLng !== null) {
        distanceKm = Math.round(awayKm(vLat, vLng, pLat, pLng));
      }
    }

    // Resolve the avatar the same way Discover does, so Matches / interview
    // threads don't fall back to a monogram when the 'cover' role is unset.
    // Private profiles keep their existing coverPhotoUrl untouched.
    const resolved = await this.resolveProfilePhotos([
      {
        userId: rest.userId,
        isPublic: rest.isPublic,
        coverPhotoUrl: rest.coverPhotoUrl ?? null,
        profileImageUrl: rest.user?.profileImageUrl ?? null,
      },
    ]);
    return {
      ...rest,
      showDistance,
      distanceKm,
      locationName: showDistance ? rest.locationName : null,
      coverPhotoUrl: resolved.get(rest.userId) ?? rest.coverPhotoUrl ?? null,
    };
  }

  async getPublicAnswers(userId: string, limit = 5): Promise<Array<{ questionId: number; question: string; answer: string }>> {
    // `questionId` is carried through so callers (in-place answer editing)
    // can join back to the exact question a save should target — never by
    // array position, which breaks the instant a row is filtered out or
    // re-ordered.
    const rows = await db
      .select({ questionId: userAnswers.questionId, question: questions.text, answer: userAnswers.answerText, answeredAt: userAnswers.answeredAt })
      .from(userAnswers)
      .innerJoin(questions, eq(userAnswers.questionId, questions.id))
      .where(and(eq(userAnswers.userId, userId), eq(userAnswers.isPrivate, false)))
      .orderBy(desc(userAnswers.answeredAt));
    return rows
      .filter((r) => typeof r.answer === "string" && r.answer.trim().length > 0)
      .slice(0, limit)
      .map((r) => ({ questionId: r.questionId, question: r.question, answer: (r.answer as string).trim() }));
  }

  async getGroupsForUser(
    targetUserId: string,
    viewerUserId: string,
  ): Promise<Array<{ id: number; name: string; iconUrl: string | null; viewerIsMember: boolean; categoryTags: string[] | null }>> {
    const theirRows = await db
      .select({ id: groups.id, name: groups.name, iconUrl: groups.iconUrl, privacyMode: groups.privacyMode, type: groups.type, isEventChat: groups.isEventChat, categoryTags: groups.categoryTags })
      .from(groupMembers)
      .innerJoin(groups, eq(groupMembers.groupId, groups.id))
      .where(eq(groupMembers.userId, targetUserId));
    if (theirRows.length === 0) return [];
    const mine = await db
      .select({ groupId: groupMembers.groupId })
      .from(groupMembers)
      .where(eq(groupMembers.userId, viewerUserId));
    const mineSet = new Set(mine.map((m) => m.groupId));
    return theirRows
      // Only rooms the viewer is in too, or ones anyone can find: never an
      // invite-only room, a circle, or an event's or a plan's own chat.
      .filter((g) => mineSet.has(g.id) || ((g.privacyMode === "open" || g.privacyMode === "request-to-join") && !isPeopleOnly(g)))
      .map((g) => ({ id: g.id, name: g.name, iconUrl: g.iconUrl, viewerIsMember: mineSet.has(g.id), categoryTags: g.categoryTags }));
  }

  async hasDiscoverPass(userId: string, targetId: string): Promise<boolean> {
    const [row] = await db.select({ id: discoverPasses.id }).from(discoverPasses)
      .where(and(eq(discoverPasses.userId, userId), eq(discoverPasses.targetId, targetId)))
      .limit(1);
    return !!row;
  }

  // Idempotent — a double-tap or a retried request must not throw on the
  // unique (userId, targetId) index; the pass already existing is success.
  async recordDiscoverPass(userId: string, targetId: string): Promise<void> {
    await db.insert(discoverPasses)
      .values({ userId, targetId })
      .onConflictDoNothing();
  }

  // "Undo" on Discover: the pass never happened, so they can come back.
  async undoDiscoverPass(userId: string, targetId: string): Promise<void> {
    await db.delete(discoverPasses)
      .where(and(eq(discoverPasses.userId, userId), eq(discoverPasses.targetId, targetId)));
  }

  async createMatch(user1Id: string, user2Id: string): Promise<Match> {
    const [match] = await db.insert(matches).values({
      user1Id,
      user2Id,
      status: "pending"
    }).returning();
    return match;
  }

  async getMatches(userId: string): Promise<Match[]> {
    return db.select().from(matches).where(
      or(eq(matches.user1Id, userId), eq(matches.user2Id, userId))
    );
  }

  async getMatch(id: number): Promise<Match | undefined> {
    const [match] = await db.select().from(matches).where(eq(matches.id, id));
    return match;
  }

  async updateMatchStatus(id: number, status: string): Promise<Match> {
    const [updated] = await db.update(matches).set({ status }).where(eq(matches.id, id)).returning();
    return updated;
  }

  async getMatchBetweenUsers(user1Id: string, user2Id: string): Promise<Match | undefined> {
    const [match] = await db.select().from(matches).where(
      and(
        eq(matches.status, "matched"),
        or(
          and(eq(matches.user1Id, user1Id), eq(matches.user2Id, user2Id)),
          and(eq(matches.user1Id, user2Id), eq(matches.user2Id, user1Id))
        )
      )
    );
    return match;
  }

  // Unlike getMatchBetweenUsers (matched only), this also catches a pending
  // request already sitting between the pair — used to stop a repeated
  // "like" from inserting a second pending row that'd double them up on the
  // incoming-likes page.
  async getActiveMatchBetweenUsers(user1Id: string, user2Id: string): Promise<Match | undefined> {
    const [match] = await db.select().from(matches).where(
      and(
        or(eq(matches.status, "matched"), eq(matches.status, "pending")),
        or(
          and(eq(matches.user1Id, user1Id), eq(matches.user2Id, user2Id)),
          and(eq(matches.user1Id, user2Id), eq(matches.user2Id, user1Id))
        )
      )
    );
    return match;
  }

  // Was a genuine N+1: one getProfileWithUser call per match, and each of
  // those re-fetched the VIEWER's own profile again too (for the distance
  // calc) — so a page with 20 matches ran roughly 40+ queries here alone,
  // and this function is called independently by /api/matches,
  // /api/likes/incoming, and /api/likes/outgoing, multiplying it further on
  // a single chat-list load. Batches the "other" profiles into one query,
  // fetches the viewer's own profile once, and resolves photos for the
  // whole batch in one query — same output shape as the old per-match
  // getProfileWithUser(otherUserId, userId) call.
  async getMatchesWithProfiles(userId: string): Promise<any[]> {
    const userMatches = await this.getMatches(userId);
    const visible = userMatches.filter((match) => {
      const isUser1 = match.user1Id === userId;
      return isUser1 ? !match.user1DeletedChat : !match.user2DeletedChat;
    });
    if (visible.length === 0) return [];

    const otherIds = Array.from(new Set(visible.map((m) => (m.user1Id === userId ? m.user2Id : m.user1Id))));
    const [rows, viewer] = await Promise.all([
      db
        .select({
          id: profiles.id,
          userId: profiles.userId,
          displayName: profiles.displayName,
          bio: profiles.bio,
          aboutMe: profiles.aboutMe,
          age: profiles.age,
          gender: profiles.gender,
          location: profiles.location,
          locationName: profiles.locationName,
          _lat: profiles.locationLat,
          _lng: profiles.locationLng,
          showDistance: profiles.showDistance,
          personalityProfile: profiles.personalityProfile,
          twinPersona: profiles.twinPersona,
          prompts: profiles.prompts,
          coverPhotoUrl: profiles.coverPhotoUrl,
          isVerified: profiles.isVerified,
          verificationStatus: profiles.verificationStatus,
          subscriptionTier: profiles.subscriptionTier,
          onboardingCompleted: profiles.onboardingCompleted,
          isPublic: profiles.isPublic,
          createdAt: profiles.createdAt,
          user: { id: users.id, firstName: users.firstName, profileImageUrl: users.profileImageUrl },
        })
        .from(profiles)
        .innerJoin(users, eq(profiles.userId, users.id))
        .where(inArray(profiles.userId, otherIds)),
      this.getProfile(userId),
    ]);

    const vLat = viewer?.locationLat ? parseFloat(String(viewer.locationLat)) : null;
    const vLng = viewer?.locationLng ? parseFloat(String(viewer.locationLng)) : null;

    const photoEntries = rows.map((r) => ({
      userId: r.userId,
      isPublic: r.isPublic,
      coverPhotoUrl: r.coverPhotoUrl ?? null,
      profileImageUrl: r.user?.profileImageUrl ?? null,
    }));
    const resolvedPhotos = await this.resolveProfilePhotos(photoEntries);

    const profileByUserId = new Map(
      rows.map((r) => {
        const { _lat, _lng, showDistance, ...rest } = r;
        let distanceKm: number | null = null;
        if (showDistance && vLat !== null && vLng !== null) {
          const pLat = _lat ? parseFloat(String(_lat)) : null;
          const pLng = _lng ? parseFloat(String(_lng)) : null;
          if (pLat !== null && pLng !== null) distanceKm = Math.round(awayKm(vLat, vLng, pLat, pLng));
        }
        return [
          r.userId,
          {
            ...forOthers(rest),
            showDistance,
            distanceKm,
            locationName: showDistance ? rest.locationName : null,
            coverPhotoUrl: resolvedPhotos.get(r.userId) ?? rest.coverPhotoUrl ?? null,
          },
        ] as const;
      }),
    );

    return visible.map((match) => {
      const isUser1 = match.user1Id === userId;
      const otherUserId = isUser1 ? match.user2Id : match.user1Id;
      return {
        ...match,
        otherProfile: profileByUserId.get(otherUserId) || null,
        isRequester: isUser1,
      };
    });
  }

  async softDeleteChat(matchId: number, userId: string): Promise<Match> {
    const match = await this.getMatch(matchId);
    if (!match) throw new Error("Match not found");
    const isUser1 = match.user1Id === userId;
    const [updated] = await db.update(matches)
      .set(isUser1 ? { user1DeletedChat: true } : { user2DeletedChat: true })
      .where(eq(matches.id, matchId))
      .returning();
    return updated;
  }

  async unmatch(matchId: number): Promise<Match> {
    const [updated] = await db.update(matches)
      .set({ status: "unmatched" })
      .where(eq(matches.id, matchId))
      .returning();
    return updated;
  }

  // Idempotent: reuses the existing interview between this pair instead of
  // inserting a new row every time "Meet their Twin" is clicked, which used
  // to leave one duplicate chat-list thread per click for the same person.
  async createInterview(requesterId: string, targetId: string): Promise<Interview> {
    const existing = await this.getInterviewBetween(requesterId, targetId);
    if (existing) return existing;
    const [interview] = await db.insert(interviews).values({
      requesterId,
      targetId,
      status: "in_progress"
    }).returning();
    return interview;
  }

  async getInterviewBetween(requesterId: string, targetId: string): Promise<Interview | undefined> {
    const [interview] = await db.select().from(interviews)
      .where(and(eq(interviews.requesterId, requesterId), eq(interviews.targetId, targetId)))
      .orderBy(desc(interviews.updatedAt))
      .limit(1);
    return interview;
  }

  async getInterviews(userId: string): Promise<Interview[]> {
    return db.select().from(interviews).where(
      or(eq(interviews.requesterId, userId), eq(interviews.targetId, userId))
    );
  }

  async getInterview(id: number): Promise<Interview | undefined> {
    const [interview] = await db.select().from(interviews).where(eq(interviews.id, id));
    return interview;
  }

  async updateInterviewTranscript(id: number, transcript: string): Promise<Interview> {
    const [updated] = await db.update(interviews)
      .set({ transcript, updatedAt: new Date() })
      .where(eq(interviews.id, id))
      .returning();
    return updated;
  }

  async updateInterviewSummary(id: number, summary: string): Promise<Interview> {
    const [updated] = await db.update(interviews)
      .set({ summary })
      .where(eq(interviews.id, id))
      .returning();
    return updated;
  }

  async updateInterviewStatus(id: number, status: string): Promise<Interview> {
    const [updated] = await db.update(interviews)
      .set({ status })
      .where(eq(interviews.id, id))
      .returning();
    return updated;
  }

  async getInterviewsWithProfiles(userId: string): Promise<any[]> {
    const userInterviews = await this.getInterviews(userId);
    const result = [];
    for (const interview of userInterviews) {
      const targetProfile = await this.getProfileWithUser(interview.targetId, userId).then((p) => p && forOthers(p));
      // When someone else asked the viewer's twin, the viewer needs to know
      // who: the thread is theirs to read (never to post in).
      const requesterProfile = interview.requesterId !== userId
        ? await this.getProfileWithUser(interview.requesterId, userId).then((p) => p && forOthers(p))
        : null;
      result.push({
        ...interview,
        targetProfile: targetProfile || null,
        requesterProfile: requesterProfile || null,
        viewerRole: interview.requesterId === userId ? "asker" : "asked",
      });
    }
    return result;
  }

  async getGroups(): Promise<Group[]> {
    return db.select().from(groups);
  }

  async getGroup(id: number): Promise<Group | undefined> {
    const [group] = await db.select().from(groups).where(eq(groups.id, id));
    return group;
  }

  async createGroup(name: string, description: string, type: string): Promise<Group> {
    const [group] = await db.insert(groups).values({ name, description, type }).returning();
    return group;
  }

  async createGroupFull(data: { name: string; description: string; type: string; ownerId: string; iconUrl?: string; categoryTags?: string[]; privacyMode?: string; mediaEnabled?: boolean; stickersEnabled?: boolean; postingPermission?: string; inviteDirectJoinEnabled?: boolean; isOfficial?: boolean; locationLabel?: string; isEventChat?: boolean }): Promise<Group> {
    const [group] = await db.insert(groups).values(data).returning();
    return group;
  }

  async updateGroup(id: number, updates: Partial<Group>): Promise<Group> {
    const [updated] = await db.update(groups)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(groups.id, id))
      .returning();
    return updated;
  }

  async deleteGroup(id: number): Promise<void> {
    await db.delete(groupMembers).where(eq(groupMembers.groupId, id));
    await db.delete(groupMessages).where(eq(groupMessages.groupId, id));
    await db.delete(groupJoinRequests).where(eq(groupJoinRequests.groupId, id));
    await db.delete(groupInviteLinks).where(eq(groupInviteLinks.groupId, id));
    await db.delete(groupModerationLogs).where(eq(groupModerationLogs.groupId, id));
    await db.delete(roomGames).where(eq(roomGames.groupId, id));
    await db.delete(roomGameScores).where(eq(roomGameScores.groupId, id));
    await db.delete(groups).where(eq(groups.id, id));
  }

  async searchGroups(query: string): Promise<Group[]> {
    return db.select().from(groups).where(
      or(
        ilike(groups.name, `%${query}%`),
        ilike(groups.description, `%${query}%`)
      )
    );
  }

  async joinGroup(groupId: number, userId: string, nickname: string): Promise<GroupMember> {
    const [member] = await db.insert(groupMembers).values({ groupId, userId, nickname }).returning();
    return member;
  }

  async getGroupMembers(groupId: number): Promise<GroupMember[]> {
    return db.select().from(groupMembers).where(eq(groupMembers.groupId, groupId));
  }

  async getGroupMember(groupId: number, userId: string): Promise<GroupMember | undefined> {
    const [member] = await db.select().from(groupMembers).where(
      and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId))
    );
    return member;
  }

  async isGroupMember(groupId: number, userId: string): Promise<boolean> {
    const [member] = await db.select().from(groupMembers).where(
      and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId))
    );
    return !!member;
  }

  async updateGroupMemberRole(groupId: number, userId: string, role: string): Promise<GroupMember> {
    const [updated] = await db.update(groupMembers)
      .set({ role })
      .where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId)))
      .returning();
    return updated;
  }

  async removeGroupMember(groupId: number, userId: string): Promise<void> {
    await db.delete(groupMembers).where(
      and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId))
    );
  }

  // The NEWEST `limit` messages (since `since`), returned oldest-first so a
  // chat can render them top to bottom. Taking the first `limit` in
  // ascending order instead froze busy rooms: past `limit` messages, nothing
  // new ever came back.
  async getGroupMessages(groupId: number, limit: number = 50, since?: Date): Promise<GroupMessage[]> {
    const where = since
      ? and(eq(groupMessages.groupId, groupId), gte(groupMessages.createdAt, since))
      : eq(groupMessages.groupId, groupId);
    const newest = await db.select().from(groupMessages)
      .where(where)
      .orderBy(desc(groupMessages.createdAt), desc(groupMessages.id))
      .limit(limit);
    return newest.reverse();
  }

  // The actual newest message (for previews), without loading a page of
  // history the way getGroupMessages does.
  async getLatestGroupMessage(groupId: number, since?: Date): Promise<GroupMessage | undefined> {
    const where = since
      ? and(eq(groupMessages.groupId, groupId), gte(groupMessages.createdAt, since))
      : eq(groupMessages.groupId, groupId);
    const [msg] = await db.select().from(groupMessages)
      .where(where)
      .orderBy(desc(groupMessages.createdAt))
      .limit(1);
    return msg;
  }

  // Unread count for one member's Lounge preview: visible messages (sent
  // since they joined) newer than their read watermark. A null watermark
  // means they've never opened the thread, so everything visible is unread.
  async getUnreadGroupMessageCount(groupId: number, since: Date | undefined, lastSeenMessageId: number | null): Promise<number> {
    const conds = since
      ? [eq(groupMessages.groupId, groupId), gte(groupMessages.createdAt, since)]
      : [eq(groupMessages.groupId, groupId)];
    if (lastSeenMessageId != null) conds.push(gt(groupMessages.id, lastSeenMessageId));
    const [row] = await db.select({ n: count() }).from(groupMessages).where(and(...conds));
    return Number(row?.n ?? 0);
  }

  // What a member can read: in an open room, the conversation from before
  // they joined too (so a busy room never looks empty to someone new); in a
  // private, invite-only or request-to-join room, only what was sent after
  // they joined. `before` pages back through older messages.
  async getVisibleGroupMessages(groupId: number, userId: string, limit: number = 50, before?: number): Promise<GroupMessage[]> {
    const member = await this.getGroupMember(groupId, userId);
    if (!member) return [];
    const group = await this.getGroup(groupId);
    const since = group?.privacyMode === "open" ? undefined : member.joinedAt ?? undefined;
    if (before === undefined) return this.getGroupMessages(groupId, limit, since);
    const conds = [eq(groupMessages.groupId, groupId), lt(groupMessages.id, before)];
    if (since) conds.push(gte(groupMessages.createdAt, since));
    const older = await db.select().from(groupMessages)
      .where(and(...conds))
      .orderBy(desc(groupMessages.createdAt), desc(groupMessages.id))
      .limit(limit);
    return older.reverse();
  }

  async getGroupMessage(messageId: number): Promise<GroupMessage | undefined> {
    const [msg] = await db.select().from(groupMessages).where(eq(groupMessages.id, messageId));
    return msg;
  }

  async sendGroupMessage(groupId: number, userId: string, nickname: string, content: string, opts?: { contentType?: string; mediaUrl?: string; replyToMessageId?: number }): Promise<GroupMessage> {
    const values: any = { groupId, userId, nickname, content };
    if (opts?.contentType) values.contentType = opts.contentType;
    if (opts?.mediaUrl) values.mediaUrl = opts.mediaUrl;
    if (opts?.replyToMessageId) values.replyToMessageId = opts.replyToMessageId;
    const [msg] = await db.insert(groupMessages).values(values).returning();
    return msg;
  }

  async deleteGroupMessage(messageId: number): Promise<GroupMessage> {
    const [msg] = await db.select().from(groupMessages).where(eq(groupMessages.id, messageId));
    const [updated] = await db.update(groupMessages)
      .set({ isDeletedByAdmin: true, originalContent: msg.content, content: "[Message deleted by admin]" })
      .where(eq(groupMessages.id, messageId))
      .returning();
    return updated;
  }

  async deleteMessageForEveryone(messageId: number): Promise<GroupMessage> {
    const [msg] = await db.select().from(groupMessages).where(eq(groupMessages.id, messageId));
    const [updated] = await db.update(groupMessages)
      .set({ deletedForEveryone: true, originalContent: msg.content, content: "[Message deleted]" })
      .where(eq(groupMessages.id, messageId))
      .returning();
    return updated;
  }

  async createJoinRequest(groupId: number, userId: string): Promise<GroupJoinRequest> {
    const [request] = await db.insert(groupJoinRequests).values({ groupId, userId }).returning();
    return request;
  }

  async getJoinRequests(groupId: number): Promise<GroupJoinRequest[]> {
    return db.select().from(groupJoinRequests)
      .where(and(eq(groupJoinRequests.groupId, groupId), eq(groupJoinRequests.status, "pending")));
  }

  async processJoinRequest(id: number, processedBy: string, status: string): Promise<GroupJoinRequest> {
    const [updated] = await db.update(groupJoinRequests)
      .set({ status, processedBy, processedAt: new Date() })
      .where(eq(groupJoinRequests.id, id))
      .returning();
    return updated;
  }

  async createInviteLink(groupId: number, createdBy: string, token: string, expiresAt?: Date): Promise<GroupInviteLink> {
    const values: any = { groupId, createdBy, token };
    if (expiresAt) values.expiresAt = expiresAt;
    const [link] = await db.insert(groupInviteLinks).values(values).returning();
    return link;
  }

  async getInviteLink(token: string): Promise<GroupInviteLink | undefined> {
    const [link] = await db.select().from(groupInviteLinks).where(
      and(eq(groupInviteLinks.token, token), eq(groupInviteLinks.isActive, true))
    );
    return link;
  }

  async revokeInviteLink(id: number, groupId: number): Promise<void> {
    await db.update(groupInviteLinks).set({ isActive: false }).where(and(eq(groupInviteLinks.id, id), eq(groupInviteLinks.groupId, groupId)));
  }

  // Called right before minting a new link so a group only ever has one live
  // invite token — otherwise each "Generate Invite Link" tap would leave the
  // previous one valid, accumulating an ever-growing set of active links.
  async deactivateGroupInviteLinks(groupId: number): Promise<void> {
    await db.update(groupInviteLinks)
      .set({ isActive: false })
      .where(and(eq(groupInviteLinks.groupId, groupId), eq(groupInviteLinks.isActive, true)));
  }

  async getGroupInviteLinks(groupId: number): Promise<GroupInviteLink[]> {
    return db.select().from(groupInviteLinks).where(eq(groupInviteLinks.groupId, groupId));
  }

  async getActiveGroupInviteLink(groupId: number): Promise<GroupInviteLink | undefined> {
    const [link] = await db.select().from(groupInviteLinks)
      .where(and(eq(groupInviteLinks.groupId, groupId), eq(groupInviteLinks.isActive, true)))
      .orderBy(desc(groupInviteLinks.createdAt))
      .limit(1);
    return link;
  }

  async createModerationLog(data: { groupId: number; messageId?: number; userId: string; action: string; reason?: string; moderatedBy?: string }): Promise<GroupModerationLog> {
    const [log] = await db.insert(groupModerationLogs).values(data).returning();
    return log;
  }

  async createPoll(groupId: number, createdBy: string, question: string, optionTexts: string[], allowMultiple: boolean): Promise<{ poll: Poll; options: PollOption[]; message: GroupMessage }> {
    const member = await this.getGroupMember(groupId, createdBy);
    const nickname = member?.nickname || "Anonymous";
    const [msg] = await db.insert(groupMessages).values({
      groupId, userId: createdBy, nickname, content: question, contentType: "poll"
    }).returning();
    const [poll] = await db.insert(polls).values({
      groupId, createdBy, question, allowMultiple, messageId: msg.id
    }).returning();
    const opts: PollOption[] = [];
    for (let i = 0; i < optionTexts.length; i++) {
      const [opt] = await db.insert(pollOptions).values({
        pollId: poll.id, text: optionTexts[i], orderIndex: i
      }).returning();
      opts.push(opt);
    }
    return { poll, options: opts, message: msg };
  }

  async getPoll(pollId: number): Promise<{ poll: Poll; options: PollOption[]; votes: PollVote[] } | undefined> {
    const [poll] = await db.select().from(polls).where(eq(polls.id, pollId));
    if (!poll) return undefined;
    const opts = await db.select().from(pollOptions).where(eq(pollOptions.pollId, pollId)).orderBy(asc(pollOptions.orderIndex));
    const votes = await db.select().from(pollVotes).where(eq(pollVotes.pollId, pollId));
    return { poll, options: opts, votes };
  }

  async votePoll(pollId: number, optionId: number, userId: string): Promise<PollVote> {
    const poll = await this.getPoll(pollId);
    if (poll && !poll.poll.allowMultiple) {
      await db.delete(pollVotes).where(
        and(eq(pollVotes.pollId, pollId), eq(pollVotes.userId, userId))
      );
    }
    // One vote per option each, however many times it's sent.
    await db.delete(pollVotes).where(and(eq(pollVotes.pollId, pollId), eq(pollVotes.optionId, optionId), eq(pollVotes.userId, userId)));
    const [vote] = await db.insert(pollVotes).values({ pollId, optionId, userId }).returning();
    return vote;
  }

  async removePollVote(pollId: number, optionId: number, userId: string): Promise<void> {
    await db.delete(pollVotes).where(
      and(eq(pollVotes.pollId, pollId), eq(pollVotes.optionId, optionId), eq(pollVotes.userId, userId))
    );
  }

  async getPollByMessageId(messageId: number): Promise<{ poll: Poll; options: PollOption[]; votes: PollVote[] } | undefined> {
    const [poll] = await db.select().from(polls).where(eq(polls.messageId, messageId));
    if (!poll) return undefined;
    return this.getPoll(poll.id);
  }

  async addReaction(messageId: number, userId: string, reaction: string): Promise<MessageReaction> {
    await db.delete(messageReactions).where(
      and(eq(messageReactions.messageId, messageId), eq(messageReactions.userId, userId), eq(messageReactions.reaction, reaction))
    );
    const [r] = await db.insert(messageReactions).values({ messageId, userId, reaction }).returning();
    return r;
  }

  async removeReaction(messageId: number, userId: string, reaction: string): Promise<void> {
    await db.delete(messageReactions).where(
      and(eq(messageReactions.messageId, messageId), eq(messageReactions.userId, userId), eq(messageReactions.reaction, reaction))
    );
  }

  async getReactions(messageId: number): Promise<MessageReaction[]> {
    return db.select().from(messageReactions).where(eq(messageReactions.messageId, messageId));
  }

  async getReactionsForMessages(messageIds: number[]): Promise<MessageReaction[]> {
    if (messageIds.length === 0) return [];
    return db.select().from(messageReactions).where(
      inArray(messageReactions.messageId, messageIds)
    );
  }

  async getMediaMessages(groupId: number): Promise<GroupMessage[]> {
    return db.select().from(groupMessages)
      .where(and(
        eq(groupMessages.groupId, groupId),
        sql`${groupMessages.contentType} IN ('image', 'video')`,
        sql`coalesce(${groupMessages.isDeletedByAdmin}, false) = false`,
        sql`coalesce(${groupMessages.deletedForEveryone}, false) = false`,
      ))
      .orderBy(desc(groupMessages.createdAt));
  }

  // The latest `limit` messages, oldest first for rendering. (Taking the
  // first `limit` in ascending order froze a long conversation at its 50th
  // message.)
  async getDirectMessages(matchId: number, limit: number = 200): Promise<DirectMessage[]> {
    const latest = await db.select().from(directMessages)
      .where(eq(directMessages.matchId, matchId))
      .orderBy(desc(directMessages.createdAt), desc(directMessages.id))
      .limit(limit);
    return latest.reverse();
  }

  async sendDirectMessage(matchId: number, senderId: string, content: string, extra: Partial<typeof directMessages.$inferInsert> = {}): Promise<DirectMessage> {
    const [msg] = await db.insert(directMessages).values({ ...extra, matchId, senderId, content }).returning();
    return msg;
  }

  async getDirectMessage(messageId: number): Promise<DirectMessage | undefined> {
    const [msg] = await db.select().from(directMessages).where(eq(directMessages.id, messageId));
    return msg;
  }

  async deleteDirectMessageByAdmin(messageId: number): Promise<DirectMessage> {
    const [msg] = await db.select().from(directMessages).where(eq(directMessages.id, messageId));
    const [updated] = await db.update(directMessages)
      .set({ isDeletedByAdmin: true, originalContent: msg.content, content: "[Message deleted by admin]" })
      .where(eq(directMessages.id, messageId))
      .returning();
    return updated;
  }

  // The true latest message for a thread-list preview — getDirectMessages
  // orders ascending (oldest-first, for rendering a conversation top to
  // bottom) so calling it with limit=1 returns the FIRST message ever sent,
  // not the last. This is the one that actually needs DESC + LIMIT 1.
  async getLastDirectMessage(matchId: number): Promise<DirectMessage | undefined> {
    const [msg] = await db.select().from(directMessages)
      .where(eq(directMessages.matchId, matchId))
      .orderBy(desc(directMessages.createdAt))
      .limit(1);
    return msg;
  }

  async getUnreadDirectMessageCount(matchId: number, userId: string): Promise<number> {
    const match = await this.getMatch(matchId);
    if (!match) return 0;
    const lastReadAt = match.user1Id === userId ? match.user1LastReadAt : match.user2LastReadAt;
    const conditions = [eq(directMessages.matchId, matchId), ne(directMessages.senderId, userId)];
    if (lastReadAt) conditions.push(gt(directMessages.createdAt, lastReadAt));
    const [{ count }] = await db.select({ count: sql<number>`count(*)::int` })
      .from(directMessages)
      .where(and(...conditions));
    return count;
  }

  async markDirectMessagesRead(matchId: number, userId: string): Promise<void> {
    const match = await this.getMatch(matchId);
    if (!match) return;
    const isUser1 = match.user1Id === userId;
    if (!isUser1 && match.user2Id !== userId) return;
    await db.update(matches)
      .set(isUser1 ? { user1LastReadAt: new Date() } : { user2LastReadAt: new Date() })
      .where(eq(matches.id, matchId));
  }

  async getUserPhotos(userId: string): Promise<UserPhoto[]> {
    return db.select().from(userPhotos)
      .where(eq(userPhotos.userId, userId))
      .orderBy(asc(userPhotos.orderIndex));
  }

  async addUserPhoto(
    userId: string,
    photoUrl: string,
    orderIndex: number,
    opts: { isMain?: boolean; width?: number; height?: number; variants?: { w800?: string; w1600?: string } } = {},
  ): Promise<UserPhoto> {
    return db.transaction(async (tx) => {
      const [photo] = await tx
        .insert(userPhotos)
        .values({
          userId,
          photoUrl,
          orderIndex,
          isMainProfilePhoto: opts.isMain ?? false,
          width: opts.width ?? null,
          height: opts.height ?? null,
          variants: opts.variants ?? null,
        })
        .returning();

      // First upload auto-fills the empty roles so the uploader shows up in
      // Discover / Matches without ever opening the role picker.
      const held = await tx
        .select({ role: userPhotos.role })
        .from(userPhotos)
        .where(eq(userPhotos.userId, userId));
      const hasCover = held.some((r) => r.role === "cover");
      const hasPortrait = held.some((r) => r.role === "portrait");

      let current = photo;
      if (!hasCover) {
        await applyPhotoRoleTx(tx, userId, current, "cover");
        current = { ...current, role: "cover" };
      } else if (!hasPortrait) {
        await applyPhotoRoleTx(tx, userId, current, "portrait");
        current = { ...current, role: "portrait", isMainProfilePhoto: true };
      }
      return current;
    });
  }

  async deleteUserPhoto(userId: string, id: number): Promise<UserPhoto | undefined> {
    return await db.transaction(async (tx) => {
      const [photo] = await tx
        .select()
        .from(userPhotos)
        .where(and(eq(userPhotos.id, id), eq(userPhotos.userId, userId)));
      if (!photo) return undefined;
      await tx.delete(userPhotos).where(eq(userPhotos.id, id));

      // Deleting the cover shouldn't silently drop the user out of Discover:
      // promote the next gallery photo (lowest orderIndex) into the role. If the
      // only thing left is the portrait, don't cannibalise it — just null the
      // mirror and let the read-side resolver fall back to the portrait.
      if (photo.role === "cover") {
        const [next] = await tx
          .select()
          .from(userPhotos)
          .where(and(eq(userPhotos.userId, userId), eq(userPhotos.role, "gallery")))
          .orderBy(asc(userPhotos.orderIndex))
          .limit(1);
        if (next) {
          await applyPhotoRoleTx(tx, userId, next, "cover");
        } else {
          await tx.update(profiles).set({ coverPhotoUrl: null }).where(eq(profiles.userId, userId));
        }
      }
      return photo;
    });
  }

  async reorderUserPhotos(userId: string, photoIds: number[]): Promise<void> {
    for (let i = 0; i < photoIds.length; i++) {
      await db.update(userPhotos)
        .set({ orderIndex: i })
        .where(and(eq(userPhotos.id, photoIds[i]), eq(userPhotos.userId, userId)));
    }
  }

  // One transaction: verify ownership, size-check for cover/portrait, then hand
  // off to applyPhotoRoleTx for the demote / promote / mirror. The partial
  // unique indexes on user_photos are the backstop — demote must land first.
  async setPhotoRole(
    userId: string,
    photoId: number,
    role: PhotoRole,
  ): Promise<{ photoId: number; role: PhotoRole; displaced: { id: number; role: PhotoRole } | null }> {
    return db.transaction(async (tx) => {
      const [photo] = await tx
        .select()
        .from(userPhotos)
        .where(and(eq(userPhotos.id, photoId), eq(userPhotos.userId, userId)));
      if (!photo) throw new PhotoNotFoundError();

      if (role === "cover" || role === "portrait") {
        const longEdge = Math.max(photo.width ?? 0, photo.height ?? 0);
        const min = ROLE_MIN_LONG_EDGE[role];
        if (longEdge > 0 && longEdge < min) throw new PhotoTooSmallError(role, longEdge, min);
      }

      const { displaced } = await applyPhotoRoleTx(tx, userId, photo, role);
      return { photoId, role, displaced };
    });
  }

  async setPhotoFocal(
    userId: string,
    photoId: number,
    target: "cover" | "portrait",
    x: number,
    y: number,
  ): Promise<UserPhoto> {
    const clamp = (n: number) => Math.min(1, Math.max(0, n));
    const patch =
      target === "cover"
        ? { coverFocalX: clamp(x), coverFocalY: clamp(y) }
        : { portraitFocalX: clamp(x), portraitFocalY: clamp(y) };
    const [row] = await db
      .update(userPhotos)
      .set(patch)
      .where(and(eq(userPhotos.id, photoId), eq(userPhotos.userId, userId)))
      .returning();
    if (!row) throw new PhotoNotFoundError();
    return row;
  }

  async updateProfilePrompts(userId: string, prompts: { q: string; a: string }[]): Promise<Profile> {
    const [row] = await db
      .update(profiles)
      .set({ prompts })
      .where(eq(profiles.userId, userId))
      .returning();
    return row;
  }

  async getProfileWeekStats(
    userId: string,
  ): Promise<{ twinTalks: number; readsOver80: number; meetsSet: number }> {
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const mine = or(eq(matches.user1Id, userId), eq(matches.user2Id, userId));
    const [[talks], [reads], [meets]] = await Promise.all([
      db
        .select({ c: count() })
        .from(twinMemory)
        .where(and(eq(twinMemory.userId, userId), eq(twinMemory.role, "user"), gt(twinMemory.createdAt, since))),
      db
        .select({ c: count() })
        .from(matches)
        .where(and(mine, gte(matches.compatibilityScore, 80), gt(matches.createdAt, since))),
      db
        .select({ c: count() })
        .from(matches)
        .where(and(mine, eq(matches.status, "matched"), gt(matches.createdAt, since))),
    ]);
    return {
      twinTalks: Number(talks?.c ?? 0),
      readsOver80: Number(reads?.c ?? 0),
      meetsSet: Number(meets?.c ?? 0),
    };
  }

  async addTwinMemory(userId: string, message: string, role: string): Promise<TwinMemoryEntry> {
    const profile = await this.getProfile(userId);
    const useForTraining = !profile?.twinTrainingOptOut;
    const [entry] = await db.insert(twinMemory).values({ userId, message, role, useForTraining }).returning();
    return entry;
  }

  async getTwinMemory(userId: string, limit: number = 100): Promise<TwinMemoryEntry[]> {
    return db.select().from(twinMemory)
      .where(eq(twinMemory.userId, userId))
      .orderBy(desc(twinMemory.createdAt))
      .limit(limit);
  }

  async updateTwinTrainingOptOut(userId: string, useForTraining: boolean): Promise<void> {
    await db.update(profiles).set({ twinTrainingOptOut: !useForTraining }).where(eq(profiles.userId, userId));
    await db.update(twinMemory)
      .set({ useForTraining })
      .where(eq(twinMemory.userId, userId));
  }

  async createNotification(userId: string, type: string, title: string, body: string, url?: string): Promise<TwinNotification> {
    const [notif] = await db.insert(twinNotifications).values({ userId, type, title, body, url: url ?? null }).returning();
    return notif;
  }

  async getNotifications(userId: string): Promise<TwinNotification[]> {
    return db.select().from(twinNotifications)
      .where(eq(twinNotifications.userId, userId))
      .orderBy(desc(twinNotifications.createdAt));
  }

  async markNotificationRead(id: number, userId: string): Promise<void> {
    await db.update(twinNotifications).set({ read: true }).where(and(eq(twinNotifications.id, id), eq(twinNotifications.userId, userId)));
  }

  // Opening a chat or a room is reading what the Activity list said about
  // it: its "replied to you" and "mentioned you" rows (url = the screen,
  // maybe with ?msg=) stop counting as unread. "/chat/1" never matches "/chat/12".
  async markNotificationsReadForPath(userId: string, path: string): Promise<void> {
    await db.update(twinNotifications).set({ read: true }).where(and(
      eq(twinNotifications.userId, userId),
      eq(twinNotifications.read, false),
      or(eq(twinNotifications.url, path), like(twinNotifications.url, `${path}?%`)),
    ));
  }

  async getUnreadNotificationCount(userId: string): Promise<number> {
    const [result] = await db.select({ value: count() }).from(twinNotifications)
      .where(and(eq(twinNotifications.userId, userId), eq(twinNotifications.read, false)));
    return result?.value ?? 0;
  }

  async createSubscription(userId: string, tier: string, stripeSubId?: string): Promise<Subscription> {
    const values: any = { userId, tier, status: "active" };
    if (stripeSubId) values.stripeSubscriptionId = stripeSubId;
    const [sub] = await db.insert(subscriptions).values(values).returning();
    return sub;
  }

  // Grants every new signup a 1-month Flame trial. Idempotent — a user who
  // already has a subscription row (e.g. re-running Google sign-in) is left
  // alone rather than getting their period reset.
  async startTrialSubscription(userId: string): Promise<Subscription | undefined> {
    const existing = await this.getSubscription(userId);
    if (existing) return undefined;
    const now = new Date();
    const [sub] = await db.insert(subscriptions).values({
      userId,
      tier: "flame",
      status: "active",
      provider: "trial",
      currentPeriodStart: now,
      currentPeriodEnd: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
    }).returning();
    return sub;
  }

  async getSubscription(userId: string): Promise<Subscription | undefined> {
    const [sub] = await db.select().from(subscriptions)
      .where(eq(subscriptions.userId, userId))
      .orderBy(desc(subscriptions.createdAt))
      .limit(1);
    return sub;
  }

  async updateSubscription(id: number, updates: Partial<Subscription>): Promise<Subscription> {
    const [updated] = await db.update(subscriptions)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(subscriptions.id, id))
      .returning();
    return updated;
  }

  async cancelSubscription(id: number): Promise<Subscription> {
    const [updated] = await db.update(subscriptions)
      .set({ status: "canceled", updatedAt: new Date() })
      .where(eq(subscriptions.id, id))
      .returning();
    return updated;
  }

  async createPayment(userId: string, amount: number, currency: string, stripeChargeId?: string, subscriptionId?: number): Promise<Payment> {
    const values: any = { userId, amount, currency, status: "completed" };
    if (stripeChargeId) values.stripeChargeId = stripeChargeId;
    if (subscriptionId) values.subscriptionId = subscriptionId;
    const [payment] = await db.insert(payments).values(values).returning();
    return payment;
  }

  async getPayments(userId: string): Promise<Payment[]> {
    return db.select().from(payments)
      .where(eq(payments.userId, userId))
      .orderBy(desc(payments.createdAt));
  }

  async getEntitlements(userId: string): Promise<Entitlement[]> {
    return db.select().from(entitlements)
      .where(eq(entitlements.userId, userId));
  }

  async addEntitlement(userId: string, type: string, quantity: number, expiresAt?: Date): Promise<Entitlement> {
    const values: any = { userId, type, quantity };
    if (expiresAt) values.expiresAt = expiresAt;
    const [ent] = await db.insert(entitlements).values(values).returning();
    return ent;
  }

  async useEntitlement(userId: string, type: string): Promise<boolean> {
    const [ent] = await db.select().from(entitlements).where(
      and(eq(entitlements.userId, userId), eq(entitlements.type, type))
    );
    if (!ent || ent.quantity <= 0) return false;
    if (ent.expiresAt && new Date(ent.expiresAt) < new Date()) return false;
    await db.update(entitlements)
      .set({ quantity: ent.quantity - 1, updatedAt: new Date() })
      .where(eq(entitlements.id, ent.id));
    return true;
  }

  async seedDemoData(): Promise<void> {
    // Tier plans. Reseed if the table is empty OR still holds the old
    // duration-based rows (no `tier`) — the stale $54 "6 Months" row must not
    // survive.
    const existingPlans = await db.select().from(plans);
    const isOldShape = existingPlans.length > 0 && existingPlans.every((p) => p.tier == null);
    if (existingPlans.length === 0 || isOldShape) {
      if (isOldShape) await db.delete(plans);
      await db.insert(plans).values([
        { name: "Free", tier: "free", priceCents: 0, isBestValue: false },
        { name: "Spark", tier: "spark", priceCents: 499, isBestValue: false },
        { name: "Flame", tier: "flame", priceCents: 999, isBestValue: true },
        { name: "Ember", tier: "ember", priceCents: 1999, isBestValue: false },
      ]);
    }

    const existingGroups = await this.getGroups();
    if (existingGroups.length > 0) return;

    await this.createGroup("Morning Coffee", "For early risers who love a good brew and deep conversations.", "interest");
    await this.createGroup("Adventure Seekers", "Hikers, travelers, and adrenaline junkies looking for their next adventure partner.", "interest");
    await this.createGroup("Book Club", "Discussing the latest sci-fi, fantasy, and literary fiction.", "interest");
    await this.createGroup("Foodies Unite", "Share your favorite recipes and restaurant discoveries.", "interest");
    await this.createGroup("Mindfulness & Growth", "For those on a journey of self-improvement and mindfulness.", "interest");

    // Five fake dating profiles — fine for a fresh local/staging database so
    // Discover isn't empty, never appropriate once real users can see them.
    // This early-return guard means they'd only ever get seeded again if the
    // groups table were wiped, but a real user's Discover feed is not the
    // place to find out this guard has a hole in it.
    if (process.env.NODE_ENV === "production") return;

    const demoUsers = [
      { id: "demo_sarah_001", email: "sarah@demo.vibeflow.app", firstName: "Sarah", lastName: "Chen", profileImageUrl: null },
      { id: "demo_james_002", email: "james@demo.vibeflow.app", firstName: "James", lastName: "Rivera", profileImageUrl: null },
      { id: "demo_elena_003", email: "elena@demo.vibeflow.app", firstName: "Elena", lastName: "Petrov", profileImageUrl: null },
      { id: "demo_alex_004", email: "alex@demo.vibeflow.app", firstName: "Alex", lastName: "Kim", profileImageUrl: null },
      { id: "demo_maya_005", email: "maya@demo.vibeflow.app", firstName: "Maya", lastName: "Johnson", profileImageUrl: null },
    ];

    for (const demoUser of demoUsers) {
      const existing = await db.select().from(users).where(eq(users.id, demoUser.id));
      if (existing.length === 0) {
        await db.insert(users).values(demoUser);
      }
    }

    const demoProfiles = [
      {
        userId: "demo_sarah_001",
        displayName: "Sarah",
        bio: "Artist & coffee lover. I find beauty in the small moments. Looking for someone who values deep conversation over small talk.",
        age: 28, gender: "Female", location: "San Francisco, CA",
        personalityProfile: { openness: 92, conscientiousness: 78, extraversion: 65, agreeableness: 88, neuroticism: 35 },
        twinPersona: "I'm Sarah's AI Twin. Sarah is a creative soul who values authenticity above all else. She believes in growth through vulnerability and seeks someone who can match her emotional depth. She loves morning hikes, gallery openings, and cooking elaborate meals while listening to jazz. She's looking for a partner who is intellectually curious and emotionally available.",
        onboardingCompleted: true, isPublic: true,
      },
      {
        userId: "demo_james_002",
        displayName: "James",
        bio: "Tech entrepreneur building the future. I believe in combining ambition with kindness. Weekend warrior who codes by day and surfs by sunset.",
        age: 31, gender: "Male", location: "Los Angeles, CA",
        personalityProfile: { openness: 85, conscientiousness: 90, extraversion: 72, agreeableness: 80, neuroticism: 28 },
        twinPersona: "I'm James's AI Twin. James is driven but grounded. He co-founded a startup focused on sustainable tech and genuinely cares about making the world better. He's looking for someone who has their own passions and ambitions, but also knows how to slow down and enjoy life. He values honesty, humor, and someone who challenges him intellectually.",
        onboardingCompleted: true, isPublic: true,
      },
      {
        userId: "demo_elena_003",
        displayName: "Elena",
        bio: "Nature enthusiast and amateur chef. I believe the best dates involve cooking together and stargazing. Looking for my adventure partner.",
        age: 26, gender: "Female", location: "Portland, OR",
        personalityProfile: { openness: 88, conscientiousness: 70, extraversion: 55, agreeableness: 92, neuroticism: 40 },
        twinPersona: "I'm Elena's AI Twin. Elena is warm-hearted and adventurous in a quiet way. She'd rather explore a hidden trail than go to a crowded club. She's passionate about sustainable living and farm-to-table cooking. She's looking for someone genuine, patient, and who shares her love for nature and good food.",
        onboardingCompleted: true, isPublic: true,
      },
      {
        userId: "demo_alex_004",
        displayName: "Alex",
        bio: "Musician & software engineer. I write code by day and compose music by night. Looking for someone who appreciates both logic and creativity.",
        age: 29, gender: "Non-binary", location: "Austin, TX",
        personalityProfile: { openness: 95, conscientiousness: 82, extraversion: 58, agreeableness: 75, neuroticism: 42 },
        twinPersona: "I'm Alex's AI Twin. Alex bridges the gap between technical precision and artistic expression. They play piano and guitar, and recently started producing electronic music. They value deep intellectual conversations and emotional authenticity. They're looking for someone who embraces complexity and isn't afraid to be different.",
        onboardingCompleted: true, isPublic: true,
      },
      {
        userId: "demo_maya_005",
        displayName: "Maya",
        bio: "Yoga instructor & travel blogger. 30 countries and counting. I believe connection is the foundation of happiness.",
        age: 27, gender: "Female", location: "New York, NY",
        personalityProfile: { openness: 90, conscientiousness: 68, extraversion: 85, agreeableness: 88, neuroticism: 30 },
        twinPersona: "I'm Maya's AI Twin. Maya is vibrant, open-minded, and deeply empathetic. She's traveled extensively and has a gift for making anyone feel comfortable. She's looking for someone with a growth mindset who is curious about the world and values meaningful experiences over material things.",
        onboardingCompleted: true, isPublic: true,
      }
    ];

    for (const demoProfile of demoProfiles) {
      const existing = await db.select().from(profiles).where(eq(profiles.userId, demoProfile.userId));
      if (existing.length === 0) {
        await db.insert(profiles).values(demoProfile);
      }
    }

  }

  async starMessage(messageId: number, userId: string, groupId: number): Promise<StarredMessage> {
    const existing = await db.select().from(starredMessages)
      .where(and(eq(starredMessages.messageId, messageId), eq(starredMessages.userId, userId)));
    if (existing.length > 0) return existing[0];
    const [starred] = await db.insert(starredMessages).values({ messageId, userId, groupId }).returning();
    return starred;
  }

  async unstarMessage(messageId: number, userId: string): Promise<void> {
    await db.delete(starredMessages)
      .where(and(eq(starredMessages.messageId, messageId), eq(starredMessages.userId, userId)));
  }

  async getStarredMessages(groupId: number, userId: string): Promise<any[]> {
    const starred = await db.select({
      id: starredMessages.id,
      messageId: starredMessages.messageId,
      starredAt: starredMessages.createdAt,
      content: groupMessages.content,
      nickname: groupMessages.nickname,
      contentType: groupMessages.contentType,
      mediaUrl: groupMessages.mediaUrl,
      messageCreatedAt: groupMessages.createdAt,
      senderId: groupMessages.userId,
    })
    .from(starredMessages)
    .innerJoin(groupMessages, eq(starredMessages.messageId, groupMessages.id))
    // The room the message is really in, never the one the star claims.
    .where(and(
      eq(groupMessages.groupId, groupId), eq(starredMessages.userId, userId),
      sql`coalesce(${groupMessages.deletedForEveryone}, false) = false`, sql`coalesce(${groupMessages.isDeletedByAdmin}, false) = false`,
    ))
    .orderBy(desc(starredMessages.createdAt));
    return starred;
  }

  async isMessageStarred(messageId: number, userId: string): Promise<boolean> {
    const [result] = await db.select().from(starredMessages)
      .where(and(eq(starredMessages.messageId, messageId), eq(starredMessages.userId, userId)));
    return !!result;
  }

  async getProfileCompletion(userId: string): Promise<{ score: number; tasks: { key: string; label: string; benefit: string; completed: boolean; weight: number }[] }> {
    const profile = await this.getProfile(userId);
    const photos = await this.getUserPhotos(userId);

    // Rebuilt on the things that get replies (docs/destira-3-upgrade-prompt.md
    // Part C5): photos, verified, a prompt answered, faith/children/marriage.
    const prompts = Array.isArray(profile?.prompts) ? (profile!.prompts as { a?: string }[]) : [];
    const answeredPrompt = prompts.some((p) => typeof p?.a === "string" && p.a.trim().length > 0);
    const tasks = [
      { key: "photos", label: photos.length === 0 ? "Add three photos" : photos.length === 1 ? "Add two more photos" : "Add one more photo", benefit: "Profiles with 3 or more photos get more likes", completed: photos.length >= 3, weight: 25 },
      { key: "verify", label: "Get verified", benefit: "One less thing for people to wonder about", completed: !!profile?.isVerified, weight: 20 },
      { key: "details", label: "Add faith, children and marriage plans", benefit: "What most people here choose on, and three taps", completed: basicsAnswered(profile?.details as ProfileDetails | null) >= 3, weight: 20 },
      { key: "prompt", label: "Answer a prompt", benefit: "Something to start a conversation with", completed: answeredPrompt, weight: 15 },
      { key: "bio", label: "Say something in your words", benefit: "Your twin sounds more like you", completed: !!(profile?.aboutMe || profile?.bio) && ((profile?.aboutMe || profile?.bio) ?? "").length > 5, weight: 10 },
      { key: "onboarding", label: "Finish Soul-Mapping", benefit: "This is what your twin learns from", completed: !!profile?.onboardingCompleted, weight: 10 },
    ];

    const totalWeight = tasks.reduce((sum, t) => sum + t.weight, 0);
    const completedWeight = tasks.filter(t => t.completed).reduce((sum, t) => sum + t.weight, 0);
    const score = Math.round((completedWeight / totalWeight) * 100);

    return { score, tasks };
  }

  async updateProfileCompletionScore(userId: string, score: number): Promise<void> {
    await db.update(profiles).set({ profileCompletionScore: score }).where(eq(profiles.userId, userId));
  }

  async getTwinProfileStructured(userId: string): Promise<TwinProfileStructured | undefined> {
    const [result] = await db.select().from(twinProfilesStructured).where(eq(twinProfilesStructured.userId, userId));
    return result;
  }

  async upsertTwinProfileStructured(userId: string, patch: Partial<TwinProfileStructured>): Promise<TwinProfileStructured> {
    // Whose twin this is never comes from what's being saved.
    const { id: _id, userId: _owner, updatedAt: _at, ...data } = patch;
    const existing = await this.getTwinProfileStructured(userId);
    if (existing) {
      const [updated] = await db.update(twinProfilesStructured)
        .set({ ...data, updatedAt: new Date() })
        .where(eq(twinProfilesStructured.userId, userId))
        .returning();
      return updated;
    }
    const [created] = await db.insert(twinProfilesStructured)
      .values({ ...data, userId } as any)
      .returning();
    return created;
  }

  async addTwinMemoryFact(
    userId: string,
    factText: string,
    source?: string,
    opts?: { sensitivity?: string[]; classified?: boolean },
  ): Promise<TwinMemoryFact> {
    const [fact] = await db.insert(twinMemoryFacts)
      .values({
        userId,
        factText,
        source: source || "chat",
        sensitivity: opts?.sensitivity ?? null,
        disclosable: opts?.classified ?? false,
      })
      .returning();
    return fact;
  }

  async getTwinMemoryFacts(userId: string, limit?: number): Promise<TwinMemoryFact[]> {
    let query = db.select().from(twinMemoryFacts)
      .where(eq(twinMemoryFacts.userId, userId))
      .orderBy(desc(twinMemoryFacts.createdAt));
    if (limit) {
      return await query.limit(limit);
    }
    return await query;
  }

  async clearExpiredMemoryFacts(): Promise<void> {
    await db.delete(twinMemoryFacts)
      .where(and(
        sql`${twinMemoryFacts.expiresAt} IS NOT NULL`,
        sql`${twinMemoryFacts.expiresAt} < NOW()`
      ));
  }

  async deleteAllTwinMemoryFacts(userId: string): Promise<void> {
    await db.delete(twinMemoryFacts).where(eq(twinMemoryFacts.userId, userId));
  }

  async clearTwinMemorySummary(userId: string): Promise<void> {
    await db.delete(twinMemorySummary).where(eq(twinMemorySummary.userId, userId));
  }

  async upsertTwinMemorySummary(userId: string, summaryText: string): Promise<TwinMemorySummaryEntry> {
    const existing = await this.getTwinMemorySummary(userId);
    if (existing) {
      const [updated] = await db.update(twinMemorySummary)
        .set({ summaryText, updatedAt: new Date() })
        .where(eq(twinMemorySummary.userId, userId))
        .returning();
      return updated;
    }
    const [created] = await db.insert(twinMemorySummary)
      .values({ userId, summaryText })
      .returning();
    return created;
  }

  async getTwinMemorySummary(userId: string): Promise<TwinMemorySummaryEntry | undefined> {
    const [result] = await db.select().from(twinMemorySummary).where(eq(twinMemorySummary.userId, userId));
    return result;
  }

  async getQuestions(): Promise<Question[]> {
    return await db.select().from(questions).orderBy(asc(questions.orderIndex));
  }

  async getQuestion(id: number): Promise<Question | undefined> {
    const [q] = await db.select().from(questions).where(eq(questions.id, id));
    return q;
  }

  async createQuestion(data: { text: string; category: string; answerType?: string; options?: any; isOnboardingQuestion?: boolean; weight?: number; orderIndex?: number }): Promise<Question> {
    const [q] = await db.insert(questions).values({
      text: data.text,
      category: data.category,
      answerType: data.answerType || "text",
      options: data.options,
      isOnboardingQuestion: data.isOnboardingQuestion || false,
      weight: data.weight || 1,
      orderIndex: data.orderIndex || 0,
    }).returning();
    return q;
  }

  async getNextQuestion(userId: string): Promise<Question | undefined> {
    const answered = await db.select({ questionId: userAnswers.questionId })
      .from(userAnswers)
      .where(eq(userAnswers.userId, userId));
    const skipped = await db.select({ questionId: questionSchedule.questionId })
      .from(questionSchedule)
      .where(and(
        eq(questionSchedule.userId, userId),
        sql`${questionSchedule.skippedAt} IS NOT NULL`,
        sql`(${questionSchedule.nextAskAt} IS NULL OR ${questionSchedule.nextAskAt} > NOW())`
      ));
    const answeredIds = answered.map(a => a.questionId);
    const skippedIds = skipped.map(s => s.questionId);
    const excludeIds = [...answeredIds, ...skippedIds];

    const allQuestions = await this.getQuestions();
    const unanswered = allQuestions.filter(q => !excludeIds.includes(q.id));

    if (unanswered.length === 0) return undefined;

    const categoryCounts: Record<string, number> = {};
    for (const a of answered) {
      const q = allQuestions.find(q2 => q2.id === a.questionId);
      if (q) categoryCounts[q.category] = (categoryCounts[q.category] || 0) + 1;
    }
    const categorySet = new Set(allQuestions.map(q => q.category));
    const allCategories = Array.from(categorySet);
    let lowestCategory = allCategories[0];
    let lowestCount = Infinity;
    for (const cat of allCategories) {
      const c = categoryCounts[cat] || 0;
      if (c < lowestCount) {
        lowestCount = c;
        lowestCategory = cat;
      }
    }

    const fromCategory = unanswered.filter(q => q.category === lowestCategory);
    const candidates = fromCategory.length > 0 ? fromCategory : unanswered;
    candidates.sort((a, b) => (b.weight || 1) - (a.weight || 1));
    return candidates[0];
  }

  async submitAnswer(userId: string, questionId: number, answerText?: string, selectedOptions?: any, ratingValue?: number, isPrivate?: boolean): Promise<UserAnswer> {
    const [answer] = await db.insert(userAnswers).values({
      userId,
      questionId,
      answerText,
      selectedOptions,
      ratingValue,
      isPrivate: isPrivate || false,
    }).returning();
    return answer;
  }

  async getUserAnswers(userId: string): Promise<UserAnswer[]> {
    return await db.select().from(userAnswers).where(eq(userAnswers.userId, userId)).orderBy(desc(userAnswers.answeredAt));
  }

  async getUserAnswer(userId: string, questionId: number): Promise<UserAnswer | undefined> {
    const [answer] = await db.select().from(userAnswers)
      .where(and(eq(userAnswers.userId, userId), eq(userAnswers.questionId, questionId)));
    return answer;
  }

  async recordQuestionAsked(userId: string, questionId: number): Promise<QuestionScheduleEntry> {
    const [entry] = await db.insert(questionSchedule).values({ userId, questionId }).returning();
    return entry;
  }

  async skipQuestion(userId: string, questionId: number): Promise<QuestionScheduleEntry> {
    const nextAsk = new Date();
    nextAsk.setDate(nextAsk.getDate() + 7);
    const [entry] = await db.insert(questionSchedule).values({
      userId,
      questionId,
      skippedAt: new Date(),
      nextAskAt: nextAsk,
    }).returning();
    return entry;
  }

  async createAuditLog(userId: string | null, eventType: string, details?: any): Promise<AuditLog> {
    const [log] = await db.insert(auditLogs).values({
      userId,
      eventType,
      details: details || {},
    }).returning();
    return log;
  }

  async getAuditLogs(userId?: string, limit?: number): Promise<AuditLog[]> {
    if (userId) {
      const q = db.select().from(auditLogs).where(eq(auditLogs.userId, userId)).orderBy(desc(auditLogs.createdAt));
      return limit ? await q.limit(limit) : await q;
    }
    const q = db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt));
    return limit ? await q.limit(limit) : await q;
  }

  async createStory(userId: string, expiresAt: Date): Promise<Story> {
    const [story] = await db.insert(stories).values({ userId, expiresAt }).returning();
    return story;
  }

  async getStory(id: number): Promise<Story | undefined> {
    const [story] = await db.select().from(stories).where(
      and(eq(stories.id, id), gt(stories.expiresAt, new Date()), lte(stories.publishAt, new Date()))
    );
    return story;
  }

  async getActiveStories(): Promise<any[]> {
    const activeStories = await db
      .select({
        id: stories.id,
        userId: stories.userId,
        createdAt: stories.createdAt,
        expiresAt: stories.expiresAt,
        publishAt: stories.publishAt,
        firstName: users.firstName,
        profileImageUrl: users.profileImageUrl,
      })
      .from(stories)
      .innerJoin(users, eq(stories.userId, users.id))
      // Scheduled stories (official Destira ones) wait for their moment.
      .where(and(gt(stories.expiresAt, new Date()), lte(stories.publishAt, new Date())))
      .orderBy(desc(stories.publishAt));

    const grouped: Record<string, { userId: string; user: { firstName: string | null; profileImageUrl: string | null }; stories: any[] }> = {};
    for (const row of activeStories) {
      if (!grouped[row.userId]) {
        grouped[row.userId] = {
          userId: row.userId,
          user: { firstName: row.firstName, profileImageUrl: row.profileImageUrl },
          stories: [],
        };
      }
      grouped[row.userId].stories.push({
        id: row.id,
        userId: row.userId,
        createdAt: row.createdAt,
        expiresAt: row.expiresAt,
        publishAt: row.publishAt,
      });
    }
    return Object.values(grouped);
  }

  async getUserStories(userId: string): Promise<Story[]> {
    await this.deleteExpiredStories();
    return db.select().from(stories)
      .where(and(eq(stories.userId, userId), gt(stories.expiresAt, new Date())))
      .orderBy(desc(stories.createdAt));
  }

  // Expiry only retires a story from the live feed (getStory/getActiveStories
  // already filter on expiresAt) — it never deletes the row. storyMedia and
  // storyComments stay forever so a reply thread in Chat still has something
  // to render ("story expired") long after the 24h window closes. Likes and
  // views are ephemeral engagement signals with no reason to survive expiry,
  // so those are the only rows actually cleaned up here.
  async deleteExpiredStories(): Promise<void> {
    const expired = await db.select({ id: stories.id }).from(stories)
      .where(lte(stories.expiresAt, new Date()));
    if (expired.length === 0) return;
    const expiredIds = expired.map((s) => s.id);
    await db.delete(storyLikes).where(inArray(storyLikes.storyId, expiredIds));
    await db.delete(storyViews).where(inArray(storyViews.storyId, expiredIds));
  }

  async addStoryMedia(storyId: number, type: string, url: string | null, caption?: string, textContent?: string, eventId?: number): Promise<StoryMedia> {
    const values: any = { storyId, type };
    if (url !== null) values.url = url;
    if (caption) values.caption = caption;
    if (textContent) values.textContent = textContent;
    if (eventId) values.eventId = eventId;
    const [media] = await db.insert(storyMedia).values(values).returning();
    return media;
  }

  async deleteStory(id: number): Promise<void> {
    await db.delete(storyMedia).where(eq(storyMedia.storyId, id));
    await db.delete(storyLikes).where(eq(storyLikes.storyId, id));
    await db.delete(storyComments).where(eq(storyComments.storyId, id));
    await db.delete(storyViews).where(eq(storyViews.storyId, id));
    await db.delete(stories).where(eq(stories.id, id));
  }

  // Every story read goes through here, so an event story always carries the
  // live event panel, wherever it is shown.
  async getStoryMedia(storyId: number): Promise<(StoryMedia & { event?: StoryEventCard | null })[]> {
    const media = await db.select().from(storyMedia).where(eq(storyMedia.storyId, storyId));
    return Promise.all(
      media.map(async (m) => (m.eventId ? { ...m, event: await getStoryEventCard(m.eventId) } : m)),
    );
  }

  async likeStory(storyId: number, userId: string): Promise<StoryLike> {
    const existing = await db.select().from(storyLikes)
      .where(and(eq(storyLikes.storyId, storyId), eq(storyLikes.userId, userId)));
    if (existing.length > 0) return existing[0];
    const [like] = await db.insert(storyLikes).values({ storyId, userId }).returning();
    return like;
  }

  async unlikeStory(storyId: number, userId: string): Promise<void> {
    await db.delete(storyLikes)
      .where(and(eq(storyLikes.storyId, storyId), eq(storyLikes.userId, userId)));
  }

  async getStoryLikes(storyId: number): Promise<StoryLike[]> {
    return db.select().from(storyLikes).where(eq(storyLikes.storyId, storyId));
  }

  async addStoryComment(storyId: number, userId: string, text: string): Promise<StoryComment> {
    const [comment] = await db.insert(storyComments).values({ storyId, userId, text }).returning();
    return comment;
  }

  async getStoryComments(storyId: number): Promise<StoryComment[]> {
    return db.select().from(storyComments).where(eq(storyComments.storyId, storyId)).orderBy(asc(storyComments.createdAt));
  }

  async addStoryView(storyId: number, userId: string): Promise<StoryView> {
    const existing = await db.select().from(storyViews)
      .where(and(eq(storyViews.storyId, storyId), eq(storyViews.userId, userId)));
    if (existing.length > 0) return existing[0];
    const [view] = await db.insert(storyViews).values({ storyId, userId }).returning();
    return view;
  }

  async getStoryViews(storyId: number): Promise<StoryView[]> {
    return db.select().from(storyViews).where(eq(storyViews.storyId, storyId));
  }

  // Both directions: a story owner shouldn't see someone they blocked in their
  // viewer/liker/reply lists, and shouldn't see someone who blocked them
  // either — otherwise the block would be detectable from the other side.
  private async getBidirectionallyBlockedIds(userId: string): Promise<Set<string>> {
    const [iBlocked, blockedMe] = await Promise.all([
      db.select({ id: blockedUsers.blockedId }).from(blockedUsers).where(eq(blockedUsers.blockerId, userId)),
      db.select({ id: blockedUsers.blockerId }).from(blockedUsers).where(eq(blockedUsers.blockedId, userId)),
    ]);
    return new Set([...iBlocked.map((r) => r.id), ...blockedMe.map((r) => r.id)]);
  }

  async getStoryViewersDetailed(storyId: number, ownerId: string): Promise<{ count: number; viewers: any[] }> {
    const blocked = await this.getBidirectionallyBlockedIds(ownerId);
    const rows = await db
      .select({
        userId: storyViews.userId,
        viewedAt: storyViews.createdAt,
        displayName: profiles.displayName,
        coverPhotoUrl: profiles.coverPhotoUrl,
        profileImageUrl: users.profileImageUrl,
      })
      .from(storyViews)
      .innerJoin(users, eq(storyViews.userId, users.id))
      .leftJoin(profiles, eq(profiles.userId, storyViews.userId))
      .where(eq(storyViews.storyId, storyId))
      .orderBy(desc(storyViews.createdAt));
    const visible = rows.filter((r) => !blocked.has(r.userId));
    return {
      count: visible.length,
      viewers: visible.map((r) => ({
        userId: r.userId,
        displayName: r.displayName || "Someone",
        photoUrl: r.coverPhotoUrl || r.profileImageUrl || null,
        viewedAt: r.viewedAt,
      })),
    };
  }

  async getStoryLikersDetailed(storyId: number, ownerId: string): Promise<{ count: number; likers: any[] }> {
    const blocked = await this.getBidirectionallyBlockedIds(ownerId);
    const rows = await db
      .select({
        userId: storyLikes.userId,
        likedAt: storyLikes.createdAt,
        displayName: profiles.displayName,
        coverPhotoUrl: profiles.coverPhotoUrl,
        profileImageUrl: users.profileImageUrl,
      })
      .from(storyLikes)
      .innerJoin(users, eq(storyLikes.userId, users.id))
      .leftJoin(profiles, eq(profiles.userId, storyLikes.userId))
      .where(eq(storyLikes.storyId, storyId))
      .orderBy(desc(storyLikes.createdAt));
    const visible = rows.filter((r) => !blocked.has(r.userId));
    return {
      count: visible.length,
      likers: visible.map((r) => ({
        userId: r.userId,
        displayName: r.displayName || "Someone",
        photoUrl: r.coverPhotoUrl || r.profileImageUrl || null,
        likedAt: r.likedAt,
      })),
    };
  }

  // One row per commenter across ALL of the owner's stories (not per-comment),
  // newest reply first — this is what backs the Chat "Story replies" filter,
  // so it reads like a thread list, not a raw comment feed. Reading is never
  // capped or tier-gated; only posting a reply is (see gate.ts story_reply).
  async getStoryRepliesForOwner(ownerId: string): Promise<any[]> {
    const blocked = await this.getBidirectionallyBlockedIds(ownerId);
    const [profile] = await db
      .select({ readAt: profiles.storyRepliesReadAt })
      .from(profiles)
      .where(eq(profiles.userId, ownerId));
    const readAt = profile?.readAt ?? null;

    const rows = await db
      .select({
        commenterId: storyComments.userId,
        text: storyComments.text,
        createdAt: storyComments.createdAt,
        storyId: storyComments.storyId,
        storyExpiresAt: stories.expiresAt,
        displayName: profiles.displayName,
        coverPhotoUrl: profiles.coverPhotoUrl,
        profileImageUrl: users.profileImageUrl,
      })
      .from(storyComments)
      .innerJoin(stories, eq(storyComments.storyId, stories.id))
      .innerJoin(users, eq(storyComments.userId, users.id))
      .leftJoin(profiles, eq(profiles.userId, storyComments.userId))
      .where(and(eq(stories.userId, ownerId), ne(storyComments.userId, ownerId)))
      .orderBy(desc(storyComments.createdAt));

    const visible = rows.filter((r) => !blocked.has(r.commenterId));

    const storyIds = Array.from(new Set(visible.map((r) => r.storyId)));
    const mediaRows = storyIds.length
      ? await db
          .select()
          .from(storyMedia)
          .where(inArray(storyMedia.storyId, storyIds))
          .orderBy(asc(storyMedia.orderIndex))
      : [];
    const mediaByStory = new Map<number, StoryMedia>();
    for (const m of mediaRows) if (!mediaByStory.has(m.storyId)) mediaByStory.set(m.storyId, m);

    const byCommenter = new Map<string, any>();
    for (const r of visible) {
      if (byCommenter.has(r.commenterId)) continue; // newest first: first hit is the latest reply
      const media = mediaByStory.get(r.storyId);
      byCommenter.set(r.commenterId, {
        commenterId: r.commenterId,
        displayName: r.displayName || "Someone",
        photoUrl: r.coverPhotoUrl || r.profileImageUrl || null,
        storyId: r.storyId,
        storySnippet: {
          expired: r.storyExpiresAt.getTime() <= Date.now(),
          caption: media?.caption ?? null,
          textContent: media?.textContent ?? null,
        },
        lastReply: { text: r.text, createdAt: r.createdAt },
        unread: readAt ? (r.createdAt ? r.createdAt > readAt : false) : true,
      });
    }
    return Array.from(byCommenter.values());
  }

  async markStoryRepliesRead(userId: string): Promise<void> {
    await db.update(profiles).set({ storyRepliesReadAt: new Date() }).where(eq(profiles.userId, userId));
  }

  async getPlans(): Promise<Plan[]> {
    return db.select().from(plans).where(eq(plans.isActive, true));
  }

  async getPlan(id: number): Promise<Plan | undefined> {
    const [plan] = await db.select().from(plans).where(eq(plans.id, id));
    return plan;
  }

  async createPlan(data: { name: string; durationDays: number; priceUsd: string; weeklyEquivalent?: string; isBestValue?: boolean; features?: string[]; stripePriceId?: string }): Promise<Plan> {
    const [plan] = await db.insert(plans).values(data).returning();
    return plan;
  }

  async updatePlan(id: number, updates: Partial<Plan>): Promise<Plan> {
    const [updated] = await db.update(plans).set(updates).where(eq(plans.id, id)).returning();
    return updated;
  }

  async updateGroupMemberMute(groupId: number, userId: string, isMuted: boolean): Promise<GroupMember> {
    const [updated] = await db.update(groupMembers)
      .set({ isMuted })
      .where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId)))
      .returning();
    return updated;
  }

  // groupMembers.nickname is a snapshot taken when someone joins — every
  // group-message send and the member list both read it directly rather
  // than re-resolving profiles.groupNickname live, so a chosen username
  // changed later in Settings silently never showed up anywhere in a group
  // someone had already joined. Called right after profiles.groupNickname
  // is updated, so every existing membership picks up the new name
  // immediately instead of only new joins seeing it.
  async syncGroupNicknameForAllMemberships(userId: string, nickname: string): Promise<void> {
    await db.update(groupMembers).set({ nickname }).where(eq(groupMembers.userId, userId));
  }

  // "Read" for a group is tracked the same coarse way as a chat app's blue
  // ticks on a group thread: one watermark per member (the newest message
  // id they've had the thread open for), not a row per message per member.
  // Never regresses — a client re-opening an old message shouldn't rewind
  // someone's watermark backwards.
  async markGroupMessagesSeen(groupId: number, userId: string, messageId: number): Promise<void> {
    await db.update(groupMembers)
      .set({ lastSeenMessageId: messageId })
      .where(and(
        eq(groupMembers.groupId, groupId),
        eq(groupMembers.userId, userId),
        or(isNull(groupMembers.lastSeenMessageId), lt(groupMembers.lastSeenMessageId, messageId)),
      ));
  }

  // "Read by" for one message: everyone else in the group whose watermark
  // has reached at least this message's id. `readerNames` is capped — this
  // is meant for a short "seen by Faith, Farai and 3 others" style readout,
  // not a full audit list for a group that could have hundreds of members.
  async getGroupMessageReadInfo(
    groupId: number,
    messageId: number,
    excludeUserId: string,
  ): Promise<{ readCount: number; totalCount: number; readerNames: string[] }> {
    const members = await db.select({
      nickname: groupMembers.nickname,
      lastSeenMessageId: groupMembers.lastSeenMessageId,
    })
      .from(groupMembers)
      .where(and(eq(groupMembers.groupId, groupId), ne(groupMembers.userId, excludeUserId)));
    const readers = members.filter((m) => m.lastSeenMessageId !== null && m.lastSeenMessageId >= messageId);
    return {
      readCount: readers.length,
      totalCount: members.length,
      readerNames: readers.slice(0, 20).map((m) => m.nickname || "Someone"),
    };
  }

  async isGroupNicknameTaken(nickname: string): Promise<boolean> {
    const [row] = await db.select().from(profiles).where(
      sql`lower(${profiles.groupNickname}) = lower(${nickname})`
    );
    return !!row;
  }

  async isGroupNicknameTakenByOther(nickname: string, currentUserId: string): Promise<boolean> {
    const [row] = await db.select().from(profiles).where(
      and(
        sql`lower(${profiles.groupNickname}) = lower(${nickname})`,
        ne(profiles.userId, currentUserId)
      )
    );
    return !!row;
  }

  // Given a desired nickname that's already taken, propose a few close
  // alternatives that are actually free. One query pulls every taken nickname
  // sharing the base, then we probe numeric/underscore variants in memory.
  async suggestAvailableGroupNicknames(base: string, count = 3): Promise<string[]> {
    const cleanedBase = base.replace(/[^a-zA-Z0-9_]/g, "").slice(0, 20) || "user";

    const rows = await db
      .select({ groupNickname: profiles.groupNickname })
      .from(profiles)
      .where(ilike(profiles.groupNickname, `${cleanedBase}%`));
    const taken = new Set(
      rows
        .map((r) => (r.groupNickname || "").toLowerCase())
        .filter(Boolean)
    );

    // Keep each candidate within the 3-20 char limit by trimming the base
    // before appending the suffix.
    const withSuffix = (suffix: string) => {
      const room = Math.max(3, 20 - suffix.length);
      return cleanedBase.slice(0, room) + suffix;
    };

    const candidates: string[] = [];
    const pushIfNew = (nick: string) => {
      if (
        nick.length >= 3 &&
        nick.length <= 20 &&
        !taken.has(nick.toLowerCase()) &&
        !candidates.some((c) => c.toLowerCase() === nick.toLowerCase())
      ) {
        candidates.push(nick);
      }
    };

    for (let n = 1; n <= 99 && candidates.length < count; n++) {
      pushIfNew(withSuffix(String(n)));
      pushIfNew(withSuffix(`_${n}`));
    }
    for (let tries = 0; tries < 50 && candidates.length < count; tries++) {
      pushIfNew(withSuffix(`_${Math.floor(1000 + Math.random() * 9000)}`));
    }
    return candidates.slice(0, count);
  }

  async createChatRequest(requesterId: string, targetId: string, groupId: number, expiresAt: Date): Promise<ChatRequest> {
    const [req] = await db.insert(chatRequests).values({ requesterId, targetId, groupId, expiresAt }).returning();
    return req;
  }

  async getChatRequest(id: number): Promise<ChatRequest | undefined> {
    const [req] = await db.select().from(chatRequests).where(eq(chatRequests.id, id));
    return req;
  }

  async getChatRequests(userId: string): Promise<ChatRequest[]> {
    return db.select().from(chatRequests).where(
      or(eq(chatRequests.requesterId, userId), eq(chatRequests.targetId, userId))
    ).orderBy(desc(chatRequests.createdAt));
  }

  async updateChatRequestStatus(id: number, status: string): Promise<ChatRequest> {
    const [updated] = await db.update(chatRequests).set({ status }).where(eq(chatRequests.id, id)).returning();
    return updated;
  }

  async searchUsers(query: string, excludeUserId: string): Promise<any[]> {
    // "%" and "_" mean "anything" to the database; here they're just typed.
    const like = `%${query.slice(0, 60).replace(/[\\%_]/g, "\\$&")}%`;
    const rows = await db
      .select({
        userId: profiles.userId,
        displayName: profiles.displayName,
        groupNickname: profiles.groupNickname,
        subscriptionTier: profiles.subscriptionTier,
        profileImageUrl: users.profileImageUrl,
      })
      .from(profiles)
      .innerJoin(users, eq(profiles.userId, users.id))
      .where(
        and(
          ne(profiles.userId, excludeUserId),
          eq(profiles.isPublic, true),
          eq(profiles.moderationStatus, "active"),
          sql`NOT EXISTS (SELECT 1 FROM ${blockedUsers} b WHERE (b.blocker_id = ${excludeUserId} AND b.blocked_id = ${profiles.userId}) OR (b.blocker_id = ${profiles.userId} AND b.blocked_id = ${excludeUserId}))`,
          or(
            ilike(profiles.displayName, like),
            ilike(profiles.groupNickname, like)
          )
        )
      )
      .limit(20);
    return rows;
  }

  async blockUser(blockerId: string, blockedId: string): Promise<BlockedUser> {
    const existing = await db.select().from(blockedUsers).where(
      and(eq(blockedUsers.blockerId, blockerId), eq(blockedUsers.blockedId, blockedId))
    );
    if (existing.length > 0) return existing[0];
    const [row] = await db.insert(blockedUsers).values({ blockerId, blockedId }).returning();
    return row;
  }

  async unblockUser(blockerId: string, blockedId: string): Promise<void> {
    await db.delete(blockedUsers).where(
      and(eq(blockedUsers.blockerId, blockerId), eq(blockedUsers.blockedId, blockedId))
    );
  }

  async getBlockedUsers(blockerId: string): Promise<BlockedUser[]> {
    return db.select().from(blockedUsers).where(eq(blockedUsers.blockerId, blockerId)).orderBy(desc(blockedUsers.createdAt));
  }

  async isBlocked(blockerId: string, blockedId: string): Promise<boolean> {
    const [row] = await db.select().from(blockedUsers).where(
      and(eq(blockedUsers.blockerId, blockerId), eq(blockedUsers.blockedId, blockedId))
    );
    return !!row;
  }

  async createSupportTicket(userId: string, subject: string, message: string): Promise<SupportTicket> {
    const [ticket] = await db.insert(supportTickets).values({ userId, subject, message }).returning();
    return ticket;
  }

  async createInviteRequest(data: InsertInviteRequest): Promise<InviteRequest> {
    const [row] = await db.insert(inviteRequests).values(data).returning();
    return row;
  }

  async incrementDailyLikes(userId: string): Promise<number> {
    const today = localDayKey(await userTimezone(userId));
    const existing = await db.select().from(dailyLikeCounts).where(
      and(eq(dailyLikeCounts.userId, userId), eq(dailyLikeCounts.date, today))
    );
    if (existing.length > 0) {
      const newCount = existing[0].count + 1;
      await db.update(dailyLikeCounts)
        .set({ count: newCount })
        .where(eq(dailyLikeCounts.id, existing[0].id));
      return newCount;
    } else {
      await db.insert(dailyLikeCounts).values({ userId, date: today, count: 1 });
      return 1;
    }
  }

  async getDailyLikeCount(userId: string): Promise<number> {
    const today = localDayKey(await userTimezone(userId));
    const [row] = await db.select().from(dailyLikeCounts).where(
      and(eq(dailyLikeCounts.userId, userId), eq(dailyLikeCounts.date, today))
    );
    return row?.count ?? 0;
  }

  async deleteAllUserData(userId: string): Promise<void> {
    // Twin data
    await db.delete(twinMemory).where(eq(twinMemory.userId, userId));
    await db.delete(twinMemoryFacts).where(eq(twinMemoryFacts.userId, userId));
    await db.delete(twinMemorySummary).where(eq(twinMemorySummary.userId, userId));
    await db.delete(twinProfilesStructured).where(eq(twinProfilesStructured.userId, userId));
    await db.delete(twinNotifications).where(eq(twinNotifications.userId, userId));
    // Messaging
    await db.delete(starredMessages).where(eq(starredMessages.userId, userId));
    await db.delete(messageReactions).where(eq(messageReactions.userId, userId));
    // Polls and games
    await db.delete(pollVotes).where(eq(pollVotes.userId, userId));
    await db.delete(roomGameScores).where(eq(roomGameScores.userId, userId));
    await db.delete(dailyQuizPlays).where(eq(dailyQuizPlays.userId, userId));
    // Q&A
    await db.delete(userAnswers).where(eq(userAnswers.userId, userId));
    await db.delete(questionSchedule).where(eq(questionSchedule.userId, userId));
    // Payments & entitlements
    await db.delete(entitlements).where(eq(entitlements.userId, userId));
    const userSubs = await db.select({ id: subscriptions.id }).from(subscriptions).where(eq(subscriptions.userId, userId));
    for (const sub of userSubs) {
      await db.delete(payments).where(eq(payments.subscriptionId, sub.id));
    }
    await db.delete(subscriptions).where(eq(subscriptions.userId, userId));
    // Audit logs
    await db.delete(auditLogs).where(eq(auditLogs.userId, userId));
    // Support
    await db.delete(supportTickets).where(eq(supportTickets.userId, userId));
    // Block lists
    await db.delete(blockedUsers).where(eq(blockedUsers.blockerId, userId));
    await db.delete(blockedUsers).where(eq(blockedUsers.blockedId, userId));
    // Daily counts
    await db.delete(dailyLikeCounts).where(eq(dailyLikeCounts.userId, userId));
    // Chat requests
    await db.delete(chatRequests).where(or(eq(chatRequests.requesterId, userId), eq(chatRequests.targetId, userId)));
    // Groups
    await db.delete(groupJoinRequests).where(eq(groupJoinRequests.userId, userId));
    await db.delete(groupModerationLogs).where(eq(groupModerationLogs.userId, userId));
    const userGroupMemberships = await db.select().from(groupMembers).where(eq(groupMembers.userId, userId));
    for (const gm of userGroupMemberships) {
      await db.delete(groupMessages).where(and(eq(groupMessages.groupId, gm.groupId), eq(groupMessages.userId, userId)));
    }
    await db.delete(groupMembers).where(eq(groupMembers.userId, userId));
    // Direct messages
    const userMatches = await this.getMatches(userId);
    for (const m of userMatches) {
      await db.delete(directMessages).where(eq(directMessages.matchId, m.id));
    }
    await db.delete(matches).where(or(eq(matches.user1Id, userId), eq(matches.user2Id, userId)));
    // Interviews
    await db.delete(interviews).where(or(eq(interviews.requesterId, userId), eq(interviews.targetId, userId)));
    // Photos
    await db.delete(userPhotos).where(eq(userPhotos.userId, userId));
    // Stories
    const userStories = await db.select({ id: stories.id }).from(stories).where(eq(stories.userId, userId));
    for (const s of userStories) {
      await db.delete(storyMedia).where(eq(storyMedia.storyId, s.id));
      await db.delete(storyLikes).where(eq(storyLikes.storyId, s.id));
      await db.delete(storyComments).where(eq(storyComments.storyId, s.id));
      await db.delete(storyViews).where(eq(storyViews.storyId, s.id));
    }
    await db.delete(storyLikes).where(eq(storyLikes.userId, userId));
    await db.delete(storyComments).where(eq(storyComments.userId, userId));
    await db.delete(storyViews).where(eq(storyViews.userId, userId));
    await db.delete(stories).where(eq(stories.userId, userId));
    // Friends: posts take their own reactions, replies and votes with them.
    await db.delete(friendPostReactions).where(eq(friendPostReactions.userId, userId));
    await db.delete(friendPostComments).where(eq(friendPostComments.authorId, userId));
    await db.delete(friendPollVotes).where(eq(friendPollVotes.userId, userId));
    await db.delete(friendPosts).where(eq(friendPosts.authorId, userId));
    await db.delete(friendAnswers).where(eq(friendAnswers.userId, userId));
    await db.delete(friendPages).where(eq(friendPages.userId, userId));
    await db.delete(friendWaves).where(or(eq(friendWaves.fromId, userId), eq(friendWaves.toId, userId)));
    await db.delete(friendPasses).where(or(eq(friendPasses.userId, userId), eq(friendPasses.targetId, userId)));
    await db.delete(friendFree).where(eq(friendFree.userId, userId));
    await db.delete(chatPrefs).where(eq(chatPrefs.userId, userId));
    await db.delete(friendHi).where(or(eq(friendHi.userId, userId), eq(friendHi.friendId, userId)));
    await db.delete(boardPlanRequests).where(eq(boardPlanRequests.userId, userId));
    await db.update(boardPlans).set({ cancelledAt: new Date() }).where(and(eq(boardPlans.hostId, userId), isNull(boardPlans.cancelledAt), gt(boardPlans.startsAt, new Date())));
    await db.update(boardPlans).set({ placeText: null }).where(eq(boardPlans.hostId, userId));
    // Profile (last, FK anchor)
    await db.delete(profiles).where(eq(profiles.userId, userId));

    // What still identifies the person or reaches them: phones and browsers
    // that get their notifications, invite and signup records, activity.
    await db.delete(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
    await db.delete(deviceTokens).where(eq(deviceTokens.userId, userId));
    await db.delete(referrals).where(or(eq(referrals.referrerUserId, userId), eq(referrals.invitedUserId, userId)));
    await db.delete(referralCodes).where(eq(referralCodes.userId, userId));
    await db.delete(profileViewGrants).where(eq(profileViewGrants.userId, userId));
    await db.delete(signupSources).where(eq(signupSources.userId, userId));
    await db.delete(shareEvents).where(eq(shareEvents.userId, userId));
    await db.delete(dailyPicks).where(eq(dailyPicks.userId, userId));
    await db.delete(userActivityDaily).where(eq(userActivityDaily.userId, userId));

    // The account itself. The row stays as an anonymous id because events,
    // groups and other members' history still point at it, but nothing on it
    // identifies the person and it can never sign in again; the email is
    // free to sign up with afresh.
    await db
      .update(users)
      .set({ email: null, passwordHash: null, firstName: null, lastName: null, profileImageUrl: null, updatedAt: new Date() })
      .where(eq(users.id, userId));
  }
}

export const storage = new DatabaseStorage();
