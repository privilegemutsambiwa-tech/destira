import { describe, it, expect } from "vitest";
import { poolMax } from "../../server/pool-size";

describe("poolMax", () => {
  it("stays small on Supabase's session-mode pooler", () => {
    expect(poolMax("postgresql://u:p@aws-0-eu-west-1.pooler.supabase.com:5432/postgres", "")).toBe(6);
    expect(poolMax("postgresql://u:p@aws-0-eu-west-1.pooler.supabase.com/postgres", "")).toBe(6);
  });
  it("allows more on transaction mode and other hosts", () => {
    expect(poolMax("postgresql://u:p@aws-0-eu-west-1.pooler.supabase.com:6543/postgres", "")).toBe(12);
    expect(poolMax("postgresql://u:p@db.example.com:5432/app", "")).toBe(12);
  });
  it("honours PG_POOL_MAX", () => {
    expect(poolMax("postgresql://u:p@aws-0-eu-west-1.pooler.supabase.com:5432/postgres", "4")).toBe(4);
    expect(poolMax(undefined, "nope")).toBe(12);
  });
});
