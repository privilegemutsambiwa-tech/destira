// After a deploy, a tab opened before it asks for screen files that are gone
// (client/src/lib/stale-build.ts): the page reloads once into the new build
// instead of showing the crash screen, and doesn't loop if that fails too.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isStaleBuildError, reloadForNewBuild, withStaleBuildReload } from "@/lib/stale-build";

describe("which errors mean the build changed", () => {
  it.each([
    "Failed to fetch dynamically imported module: https://www.destira.date/assets/PhotoManager-BJjWAT03.js",
    "Importing a module script failed.",
    "error loading dynamically imported module: https://www.destira.date/assets/CityPage-D2QI8fx3.js",
    "Unable to preload CSS for /assets/Lounge-abc.css",
  ])("%s", (message) => {
    expect(isStaleBuildError(new TypeError(message))).toBe(true);
  });

  it("other crashes are left alone", () => {
    expect(isStaleBuildError(new TypeError("Cannot read properties of undefined (reading 'name')"))).toBe(false);
    expect(isStaleBuildError("Script error.")).toBe(false);
  });
});

describe("reloading once", () => {
  const reload = vi.fn();
  const store = new Map<string, string>();
  beforeEach(() => {
    reload.mockReset();
    store.clear();
    vi.stubGlobal("window", { location: { reload } });
    vi.stubGlobal("sessionStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("reloads the first time, then lets a second failure through", () => {
    expect(reloadForNewBuild()).toBe(true);
    expect(reloadForNewBuild()).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("a stale screen import waits for the reload instead of failing", async () => {
    const load = withStaleBuildReload(() => Promise.reject(new TypeError("Importing a module script failed.")));
    const settled = vi.fn();
    load().then(settled, settled);
    await new Promise((r) => setTimeout(r, 10));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(settled).not.toHaveBeenCalled();
  });

  it("an import Vite resolved with nothing (its preload error started the reload) waits too", async () => {
    // Vite's preload helper returns undefined once vite:preloadError was
    // prevented; reading .default from it crashed the screen.
    const load = withStaleBuildReload(() => Promise.resolve(undefined as unknown as { default: () => null }));
    const settled = vi.fn();
    load().then(settled, settled);
    await new Promise((r) => setTimeout(r, 10));
    expect(settled).not.toHaveBeenCalled();
  });

  it("a screen that loads resolves as usual", async () => {
    const screen = { default: () => null };
    await expect(withStaleBuildReload(() => Promise.resolve(screen))()).resolves.toBe(screen);
  });

  it("a real error in a screen still rejects", async () => {
    const load = withStaleBuildReload(() => Promise.reject(new Error("boom")));
    await expect(load()).rejects.toThrow("boom");
    expect(reload).not.toHaveBeenCalled();
  });
});
