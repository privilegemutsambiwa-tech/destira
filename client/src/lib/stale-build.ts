// After a deploy, the old build's screen files (/assets/Foo-<hash>.js) are
// gone. A tab that was opened before the deploy still runs the old code, so
// the first time it opens a screen it hasn't loaded yet, the import fails:
//   Chrome:  "Failed to fetch dynamically imported module: …/PhotoManager-….js"
//   Safari:  "Importing a module script failed."
//   Firefox: "error loading dynamically imported module"
// Nothing is broken for anyone who loads the page fresh. The fix for the
// member is to load the new build, so we reload the page once, quietly,
// instead of showing "Something broke on our side".

const STALE_CHUNK =
  /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS|Loading (CSS )?chunk [\w-]+ failed|ChunkLoadError|is not a valid JavaScript MIME type/i;

export function isStaleBuildError(error: unknown): boolean {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error ?? "");
  return STALE_CHUNK.test(message);
}

const KEY = "destira:stale-build-reload";
// If the reload didn't fix it (the file really is missing, or the member is
// offline), don't loop: the second failure within this window is shown and
// reported as a real crash.
const WINDOW_MS = 60_000;

/**
 * Reload once into the newest build. Returns true when a reload has started
 * (the caller should render nothing and wait), false when we already tried
 * recently and the error should be handled as a real crash.
 */
export function reloadForNewBuild(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const last = Number(sessionStorage.getItem(KEY) || 0);
    if (Date.now() - last < WINDOW_MS) return false;
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch {
    // Private mode without storage: still reload, but only once per page.
    if ((window as any).__destiraStaleReload) return false;
    (window as any).__destiraStaleReload = true;
  }
  window.location.reload();
  return true;
}

/**
 * Wrap a dynamic import so a stale-build failure reloads the page instead of
 * rejecting. While the reload is underway the promise never settles, so the
 * Suspense fallback (the loading logo) stays up rather than a crash screen.
 */
export function withStaleBuildReload<T>(load: () => Promise<T>): () => Promise<T> {
  return () =>
    load().then(
      // When a screen's preloaded files fail, Vite hands the error to
      // initStaleBuildReload below; once that has started the reload, Vite
      // resolves the import with undefined instead of the screen. Reading
      // .default from that crashed the screen ("Cannot read properties of
      // undefined (reading 'default')") a moment before the reload landed.
      // Wait for the reload instead.
      (module) => (module == null ? new Promise<T>(() => {}) : module),
      (error) => {
        if (isStaleBuildError(error) && reloadForNewBuild()) return new Promise<T>(() => {});
        throw error;
      },
    );
}

/** Vite fires this when a screen's preloaded files can't be fetched. */
export function initStaleBuildReload() {
  window.addEventListener("vite:preloadError", (event) => {
    if (reloadForNewBuild()) event.preventDefault();
  });
}
