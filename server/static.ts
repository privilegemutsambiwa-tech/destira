import express, { type Express } from "express";
import fs from "fs";
import path from "path";
import { withInviteMeta } from "./group-invite";

export function serveStatic(app: Express) {
  const distPath = path.resolve(__dirname, "public");
  if (!fs.existsSync(distPath)) {
    throw new Error(
      `Could not find the build directory: ${distPath}, make sure to build the client first`,
    );
  }

  // Built screen files carry a hash in their name, so they never change and
  // can be cached for good. index.html must always be checked again, or a
  // browser keeps an old copy that points at files the last deploy removed.
  app.use(
    express.static(distPath, {
      setHeaders(res, filePath) {
        if (filePath.endsWith(".html")) res.setHeader("Cache-Control", "no-cache");
        else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        }
      },
    }),
  );

  // A screen file that isn't here (an old tab asking for the build before the
  // last deploy) is a 404, not index.html: HTML served as a script fails in a
  // confusing way, and the page reloads into the new build either way
  // (client/src/lib/stale-build.ts).
  app.use("/assets", (_req, res) => {
    res.status(404).setHeader("Cache-Control", "no-store");
    res.end();
  });

  // fall through to index.html if the file doesn't exist — enriched with a
  // group invite's OG tags first when the URL is /join/:token (see
  // withInviteMeta in ./vite; same enrichment, same source of truth, as the
  // dev-mode path — the plain built file is served untouched otherwise).
  app.use("/{*path}", async (req, res) => {
    const indexPath = path.resolve(distPath, "index.html");
    try {
      const template = await fs.promises.readFile(indexPath, "utf-8");
      const page = await withInviteMeta(req.originalUrl, req, template);
      res.status(200).set({ "Content-Type": "text/html", "Cache-Control": "no-cache" }).end(page);
    } catch {
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(indexPath);
    }
  });
}
