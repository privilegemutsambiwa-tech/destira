// The visitor's own network address, for limits and logs.
//
// The live site sits behind Cloudflare, which writes CF-Connecting-IP itself
// on every request (anything a visitor sends under that name is replaced).
// X-Forwarded-For's first entry is whatever the visitor typed, so it must
// never decide anything.
import type { Request } from "express";
import { isIP } from "net";

export function clientIp(req: Request): string {
  if (process.env.NODE_ENV === "production") {
    const cf = req.headers["cf-connecting-ip"];
    if (typeof cf === "string" && isIP(cf.trim())) return cf.trim();
  }
  return req.ip || req.socket?.remoteAddress || "unknown";
}
