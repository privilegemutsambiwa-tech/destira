// Who may see, join and edit an event (shared/event-access.ts), and the feed
// reading hours and weekdays in Harare time (server/events-fit.ts).
import { it, expect, describe } from "vitest";
import { canSeeEvent, joinRefusal, pickHostEdit, HOST_EDITABLE_FIELDS } from "../../shared/event-access";
import { timeWindowOf, harareWeekday } from "../../server/events-fit";
import { interestsInCommon } from "../../server/events";

const base = {
  status: "published",
  visibility: "public",
  hostUserId: "host",
  leadUserId: null as string | null,
  groupId: null as number | null,
  startsAt: new Date("2026-12-20T17:00:00Z"),
  endsAt: null as Date | null,
};
const stranger = { viewerId: "u1", onList: false, inGroup: false };

describe("canSeeEvent", () => {
  it("shows public published events to anyone", () => {
    expect(canSeeEvent(base, stranger)).toBe(true);
  });
  it("hides invite-only events from strangers but not from the host or people on the list", () => {
    const e = { ...base, visibility: "invite" };
    expect(canSeeEvent(e, stranger)).toBe(false);
    expect(canSeeEvent(e, { ...stranger, viewerId: "host" })).toBe(true);
    expect(canSeeEvent(e, { ...stranger, onList: true })).toBe(true);
  });
  it("shows group events only to the group", () => {
    const e = { ...base, visibility: "group", groupId: 7 };
    expect(canSeeEvent(e, stranger)).toBe(false);
    expect(canSeeEvent(e, { ...stranger, inGroup: true })).toBe(true);
  });
  it("hides events still in review or draft from everyone but the host", () => {
    for (const status of ["pending_review", "draft"]) {
      expect(canSeeEvent({ ...base, status }, stranger)).toBe(false);
      expect(canSeeEvent({ ...base, status }, { ...stranger, viewerId: "host" })).toBe(true);
    }
  });
  it("lets the lead of an official event see it", () => {
    expect(canSeeEvent({ ...base, status: "pending_review", leadUserId: "u1" }, stranger)).toBe(true);
  });
  it("keeps a called-off public event readable", () => {
    expect(canSeeEvent({ ...base, status: "cancelled" }, stranger)).toBe(true);
  });
});

describe("joinRefusal", () => {
  const before = new Date("2026-12-20T10:00:00Z");
  it("allows a published event that hasn't ended", () => {
    expect(joinRefusal(base, before)).toBeNull();
  });
  it("refuses called-off, unpublished and finished events", () => {
    expect(joinRefusal({ ...base, status: "cancelled" }, before)).toBe("cancelled");
    expect(joinRefusal({ ...base, status: "pending_review" }, before)).toBe("not_open");
    // No end time: taken to last 4 hours, so 17:00 + 4h = 21:00 UTC.
    expect(joinRefusal(base, new Date("2026-12-20T20:59:00Z"))).toBeNull();
    expect(joinRefusal(base, new Date("2026-12-20T21:01:00Z"))).toBe("over");
  });
});

describe("pickHostEdit", () => {
  it("keeps only the editable fields", () => {
    const out = pickHostEdit({
      title: "New", chatGroupId: 99, groupId: 3, visibility: "public", placeId: 1, addressLine: "x",
      seatModel: "curated", genderPolicy: "mixed", coverImageUrl: "https://evil.example/x.png", seatCount: 12,
    });
    expect(out).toEqual({ title: "New", seatCount: 12 });
  });
  it("never lists fields that move people, money or chats", () => {
    for (const f of ["chatGroupId", "groupId", "visibility", "placeId", "addressLine", "lat", "lng", "seatModel", "genderPolicy", "costModel", "ticketCents", "coverImageUrl"]) {
      expect((HOST_EDITABLE_FIELDS as readonly string[]).includes(f)).toBe(false);
    }
  });
});

describe("Harare time", () => {
  it("reads 17:00 UTC as a 19:00 evening in Harare", () => {
    expect(timeWindowOf(new Date("2026-12-20T17:00:00Z"))).toBe("evening");
  });
  it("reads 23:00 UTC Saturday as Sunday in Harare", () => {
    // 2026-12-19 is a Saturday.
    expect(harareWeekday(new Date("2026-12-19T23:00:00Z"))).toBe(0);
  });
});

describe("interestsInCommon", () => {
  it("counts people going who share 2+ interests, and names the most shared", () => {
    const out = interestsInCommon(
      ["Hiking", "Jazz", "Cooking", "Chess"],
      [["hiking", "jazz"], ["jazz", "cooking", "football"], ["hiking"], ["chess", "jazz", "hiking"]],
    );
    expect(out.count).toBe(3);
    expect(out.interests).toEqual(["Jazz", "Hiking"]);
  });
  it("is empty when nobody shares enough", () => {
    expect(interestsInCommon(["Hiking"], [["hiking"], []])).toEqual({ count: 0, interests: [] });
  });
});
