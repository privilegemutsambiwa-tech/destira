// Lounge rooms: polls, games, reactions, room pictures and search.
// Split out of server/routes.ts; registered in the same order as before.
import type { Express } from "express";
import { announceJoin } from "../room-welcome";
import { storage } from "../storage";
import { and } from "drizzle-orm";
import { BadPictureError, storePicture } from "../uploads";
import { cantEnter, mayAdd, roomDetails, typedText } from "../room-access";
import { denyIfFiltered } from "../room-safety";
import { denyIfCantPost } from "../lounge-moderation";
import * as safety from "../safety";
import * as gate from "../gate";
import { upload, getUserId, requireGroupMessageAccess } from "./shared";

export function registerGroupExtrasRoutes(app: Express) {
  // Poll endpoints
  app.post("/api/groups/:id/polls", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    const groupId = parseInt(req.params.id);
    const allowMultiple = req.body?.allowMultiple;
    const question = typedText(req.body?.question, 300);
    const options = Array.isArray(req.body?.options) ? req.body.options.slice(0, 13).map((o: unknown) => typedText(o, 120)).filter((o: string | null): o is string => !!o) : [];
    try {
      const member = await storage.getGroupMember(groupId, userId);
      if (!member) return res.status(403).json({ message: "Must join group first" });
      const room = await storage.getGroup(groupId);
      if (await denyIfCantPost(res, room, member)) return;
      if (await denyIfFiltered(res, groupId, member, [question, ...options].join("\n"))) return;
      if (await safety.blockIfHeld(res, userId)) return;
      if (!question || options.length < 2 || options.length > 12) {
        return res.status(400).json({ message: "Poll needs a question and 2-12 options" });
      }
      const result = await storage.createPoll(groupId, userId, question, options, !!allowMultiple);
      res.status(201).json(result);
    } catch (e) {
      res.status(500).json({ message: "Failed to create poll" });
    }
  });

  app.get("/api/polls/:pollId", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    try {
      const result = await storage.getPoll(parseInt(req.params.pollId));
      if (!result) return res.status(404).json({ message: "Poll not found" });
      const member = await storage.getGroupMember(result.poll.groupId, userId);
      if (!member) return res.status(403).json({ message: "Not authorized" });
      res.json(result);
    } catch (e) {
      res.status(500).json({ message: "Failed to fetch poll" });
    }
  });

  app.get("/api/messages/:messageId/poll", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    try {
      const access = await requireGroupMessageAccess(parseInt(req.params.messageId), userId);
      if (!access.ok) return res.status(access.status).json(access.body);
      const result = await storage.getPollByMessageId(access.message.id);
      if (!result) return res.status(404).json({ message: "Poll not found" });
      res.json(result);
    } catch (e) {
      res.status(500).json({ message: "Failed to fetch poll" });
    }
  });

  app.post("/api/polls/:pollId/vote", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    const optionId = Number(req.body?.optionId);
    try {
      const pollId = parseInt(req.params.pollId);
      const poll = await storage.getPoll(pollId);
      if (!poll) return res.status(404).json({ message: "Poll not found" });
      const member = await storage.getGroupMember(poll.poll.groupId, userId);
      if (!member) return res.status(403).json({ message: "Not authorized" });
      if (!poll.options.some((o) => o.id === optionId)) return res.status(400).json({ message: "That isn't one of the choices." });
      const vote = await storage.votePoll(pollId, optionId, userId);
      res.status(201).json(vote);
    } catch (e) {
      res.status(500).json({ message: "Failed to vote" });
    }
  });

  app.delete("/api/polls/:pollId/vote", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    const { optionId } = req.body;
    try {
      await storage.removePollVote(parseInt(req.params.pollId), optionId, userId);
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ message: "Failed to remove vote" });
    }
  });

  app.post("/api/messages/:messageId/reactions", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    // One emoji (some are several characters long), not a message.
    const reaction = typeof req.body?.reaction === "string" ? req.body.reaction.trim() : "";
    if (!reaction || reaction.length > 16) return res.status(400).json({ message: "Pick a reaction." });
    try {
      const access = await requireGroupMessageAccess(parseInt(req.params.messageId), userId);
      if (!access.ok) return res.status(access.status).json(access.body);
      const r = await storage.addReaction(access.message.id, userId, reaction);
      res.status(201).json(r);
    } catch (e) {
      res.status(500).json({ message: "Failed to add reaction" });
    }
  });

  app.delete("/api/messages/:messageId/reactions", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    const { reaction } = req.body;
    try {
      const access = await requireGroupMessageAccess(parseInt(req.params.messageId), userId);
      if (!access.ok) return res.status(access.status).json(access.body);
      await storage.removeReaction(access.message.id, userId, reaction);
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ message: "Failed to remove reaction" });
    }
  });

  app.get("/api/messages/:messageId/reactions", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    try {
      const access = await requireGroupMessageAccess(parseInt(req.params.messageId), userId);
      if (!access.ok) return res.status(access.status).json(access.body);
      const reactions = await storage.getReactions(access.message.id);
      res.json(reactions);
    } catch (e) {
      res.status(500).json({ message: "Failed to fetch reactions" });
    }
  });

  // Group photo upload
  app.post("/api/groups/:id/photo", upload.single("image"), async (req: any, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    const groupId = parseInt(req.params.id);
    try {
      const member = await storage.getGroupMember(groupId, userId);
      if (!member || (member.role !== "owner" && member.role !== "admin")) {
        return res.status(403).json({ message: "Not authorized" });
      }
      if (!req.file) return res.status(400).json({ message: "No image provided" });
      const { url } = await storePicture(userId, req.file.buffer);
      await storage.updateGroup(groupId, { groupPhotoUrl: url });
      res.json({ url });
    } catch (e) {
      if (e instanceof BadPictureError) return res.status(e.status).json({ message: e.message });
      res.status(500).json({ message: "Failed to upload group photo" });
    }
  });

  // Group icon upload
  app.post("/api/groups/:id/upload-icon", upload.single("image"), async (req: any, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    const groupId = parseInt(req.params.id);
    try {
      const member = await storage.getGroupMember(groupId, userId);
      if (!member || (member.role !== "owner" && member.role !== "admin")) {
        return res.status(403).json({ message: "Not authorized" });
      }
      if (!req.file) return res.status(400).json({ message: "No image provided" });
      const { url } = await storePicture(userId, req.file.buffer);
      await storage.updateGroup(groupId, { iconUrl: url });
      res.json({ url });
    } catch (e) {
      if (e instanceof BadPictureError) return res.status(e.status).json({ message: e.message });
      res.status(500).json({ message: "Failed to upload group icon" });
    }
  });

  // Group banner upload
  app.post("/api/groups/:id/upload-banner", upload.single("image"), async (req: any, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    const groupId = parseInt(req.params.id);
    try {
      const member = await storage.getGroupMember(groupId, userId);
      if (!member || (member.role !== "owner" && member.role !== "admin")) {
        return res.status(403).json({ message: "Not authorized" });
      }
      if (!req.file) return res.status(400).json({ message: "No image provided" });
      const { url } = await storePicture(userId, req.file.buffer);
      await storage.updateGroup(groupId, { bannerUrl: url });
      res.json({ url });
    } catch (e) {
      if (e instanceof BadPictureError) return res.status(e.status).json({ message: e.message });
      res.status(500).json({ message: "Failed to upload group banner" });
    }
  });

  // Toggle mute for current user in group
  app.post("/api/groups/:id/mute", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    const groupId = parseInt(req.params.id);
    try {
      const member = await storage.getGroupMember(groupId, userId);
      if (!member) return res.status(403).json({ message: "Not a member" });
      const newMuted = !member.isMuted;
      await storage.updateGroupMemberMute(groupId, userId, newMuted);
      res.json({ isMuted: newMuted });
    } catch (e) {
      res.status(500).json({ message: "Failed to toggle mute" });
    }
  });

  // Add member to group (user search + add)
  app.post("/api/groups/:id/members/add", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    const groupId = parseInt(req.params.id);
    const { targetUserId } = req.body;
    if (typeof targetUserId !== "string" || !targetUserId) return res.status(400).json({ message: "targetUserId required" });
    try {
      const requester = await storage.getGroupMember(groupId, userId);
      if (!requester) return res.status(403).json({ message: "Not a member" });
      const group = await storage.getGroup(groupId);
      if (!group) return res.status(404).json({ message: "Group not found" });
      if (!group.canMembersAddOthers && requester.role === "member") {
        return res.status(403).json({ message: "Only admins can add members" });
      }
      const full = cantEnter(group, (await storage.getGroupMembers(groupId)).length);
      if (full) return res.status(409).json({ message: full });
      if (!(await mayAdd(userId, targetUserId)) || !(await storage.getProfile(targetUserId))) {
        return res.status(403).json({ message: "You can't add this person." });
      }
      const alreadyMember = await storage.isGroupMember(groupId, targetUserId);
      if (alreadyMember) return res.status(409).json({ message: "Already a member" });
      const gj = await gate.checkGate(targetUserId, "join_group");
      if (!gj.ok) {
        return res.status(403).json({
          groupCapped: true,
          message: `They're in ${gj.used} rooms already, the most their plan allows. They'll need to leave one before joining this one.`,
        });
      }
      const targetProfile = await storage.getProfile(targetUserId);
      const nickname = targetProfile?.groupNickname || targetProfile?.displayName || "Anonymous";
      const member = await storage.joinGroup(groupId, targetUserId, nickname);
      await announceJoin(groupId, targetUserId, nickname);
      await storage.createNotification(targetUserId, "group_added", "Added to Group", `You've been added to "${group.name}"`);
      res.status(201).json(member);
    } catch (e) {
      res.status(500).json({ message: "Failed to add member" });
    }
  });

  // Search group messages
  app.get("/api/groups/:id/messages/search", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    const groupId = parseInt(req.params.id);
    const query = (req.query.q as string || "").toLowerCase().trim();
    if (!query) return res.json([]);
    try {
      const member = await storage.getGroupMember(groupId, userId);
      if (!member) return res.status(403).json({ message: "Not a member" });
      const msgs = await storage.getGroupMessages(groupId, 500, member.joinedAt ?? undefined);
      const results = msgs.filter(m =>
        !m.deletedForEveryone && !m.isDeletedByAdmin &&
        m.content.toLowerCase().includes(query)
      ).slice(-50);
      res.json(results.map((m) => ({ ...m, originalContent: null, mediaKey: null })));
    } catch (e) {
      res.status(500).json({ message: "Failed to search messages" });
    }
  });

  // User search for adding to groups
  app.get("/api/users/search", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    const query = (req.query.q as string || "").trim();
    if (query.length < 2) return res.json([]);
    try {
      const results = await storage.searchUsers(query, userId);
      res.json(results);
    } catch (e) {
      res.status(500).json({ message: "Failed to search users" });
    }
  });

  // PATCH /api/groups/:id for admin settings (alias PUT)
  app.patch("/api/groups/:id", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    const groupId = parseInt(req.params.id);
    try {
      const member = await storage.getGroupMember(groupId, userId);
      if (!member || (member.role !== "owner" && member.role !== "admin")) {
        return res.status(403).json({ message: "Only admins can edit group settings" });
      }
      const updated = await storage.updateGroup(groupId, roomDetails(req.body));
      res.json(updated);
    } catch (e) {
      res.status(500).json({ message: "Failed to update group" });
    }
  });
}
