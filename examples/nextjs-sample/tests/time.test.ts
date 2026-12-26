import { describe, expect, it } from "vitest";
import { GET } from "@/app/api/time/route";

describe("GET /api/time", () => {
  it("returns the current time as ISO 8601", async () => {
    const res = GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(new Date(body.now).toISOString()).toBe(body.now);
  });
});
