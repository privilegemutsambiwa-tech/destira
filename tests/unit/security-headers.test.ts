import { afterAll, beforeAll, expect, it } from "vitest";
import express from "express";
import type { AddressInfo } from "net";
import type { Server } from "http";
import { securityHeaders } from "../../server/security-headers";

let server: Server;
beforeAll(async () => {
  // Throws here, as the real server would on start, if helmet rejects it.
  const app = express().use(securityHeaders()).get("/", (_req, res) => { res.send("ok"); });
  server = await new Promise<Server>((r) => { const s = app.listen(0, () => r(s)); });
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

it("starts, keeps other sites from framing ours, and leaves scripts alone", async () => {
  const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
  const csp = res.headers.get("content-security-policy") ?? "";
  expect(csp).toContain("frame-ancestors 'self'");
  expect(csp).toContain("object-src 'none'");
  expect(csp).toContain("base-uri 'self'");
  expect(csp).not.toMatch(/default-src|script-src/);
});
