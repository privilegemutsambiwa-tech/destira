import { beforeAll, describe, expect, it } from "vitest";
import { ensureMediaLinks, linkStore } from "../../server/media-links";

const day = 86_400_000;
describe("photo links kept through a restart", () => {
  beforeAll(ensureMediaLinks);
  it("keeps the first link while it still has long enough to run", async () => {
    const until = Date.now() + 14 * day;
    const enough = Date.now() + 7 * day;
    await linkStore.keep("k", { url: "one", until }, enough);
    expect((await linkStore.keep("k", { url: "two", until }, enough)).url).toBe("one");
    expect((await linkStore.get("k"))!.until).toBe(until);
  });
  it("replaces one that's running out, and forgets deleted files", async () => {
    await linkStore.keep("old", { url: "one", until: Date.now() + day }, Date.now());
    expect((await linkStore.keep("old", { url: "two", until: Date.now() + 14 * day }, Date.now() + 7 * day)).url).toBe("two");
    await linkStore.drop(["old"]);
    expect(await linkStore.get("old")).toBeNull();
  });
});
