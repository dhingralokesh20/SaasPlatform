import { describe, it, expect } from "vitest";
import {
  acceptInvitationSchema,
  createInvitationSchema,
  invitationParamsSchema,
  listInvitationsQuerySchema,
} from "../invitation.validation";

const token = "a".repeat(64);
const uuid = "11111111-1111-4111-8111-111111111111";

describe("invitation request validation", () => {
  it("accepts 1 to 20 recipients and rejects more", () => {
    const emails = (n: number) => Array.from({ length: n }, (_, i) => `u${i}@x.test`);

    expect(createInvitationSchema.safeParse({ emails: emails(20) }).success).toBe(true);
    expect(createInvitationSchema.safeParse({ emails: emails(21) }).success).toBe(false);
    expect(createInvitationSchema.safeParse({ emails: [] }).success).toBe(false);
    expect(createInvitationSchema.safeParse({ emails: ["  "] }).success).toBe(false);
    expect(createInvitationSchema.safeParse({ emails: ["a".repeat(255)] }).success).toBe(false);
    expect(
      createInvitationSchema.safeParse({ emails: ["a@x.test"], role: "ADMIN" }).success,
    ).toBe(false);
  });

  it("only accepts well-formed opaque tokens", () => {
    expect(acceptInvitationSchema.safeParse({ token }).success).toBe(true);
    for (const bad of ["", "short", "g".repeat(64), `${token}0`]) {
      expect(acceptInvitationSchema.safeParse({ token: bad }).success).toBe(false);
    }
  });

  it("requires UUID route ids", () => {
    expect(
      invitationParamsSchema.safeParse({ organizationId: uuid, invitationId: uuid }).success,
    ).toBe(true);
    expect(
      invitationParamsSchema.safeParse({ organizationId: "1 OR 1=1", invitationId: uuid }).success,
    ).toBe(false);
  });

  it("parses list filters with bounded paging", () => {
    expect(listInvitationsQuerySchema.parse({})).toEqual({ limit: 50, offset: 0 });
    expect(listInvitationsQuerySchema.parse({ status: "EXPIRED", limit: "10" })).toEqual({
      status: "EXPIRED",
      limit: 10,
      offset: 0,
    });
    expect(listInvitationsQuerySchema.safeParse({ limit: "1000" }).success).toBe(false);
    expect(listInvitationsQuerySchema.safeParse({ status: "DECLINED" }).success).toBe(false);
  });
});
