import { describe, expect, expectTypeOf, it } from "vitest";
import {
  EventSchema,
  UserRegisteredEventSchema,
  UserRegisteredPayloadSchema,
  type UserRegisteredEvent,
  type ValidatedEvent,
} from "../src";

const userId = "6f1c2b8e-3d4a-4f5b-9c6d-7e8f9a0b1c2d";
const registered = {
  eventId: "8a7b6c5d-4e3f-4a1b-9c8d-7e6f5a4b3c2d",
  eventType: "USER_REGISTERED",
  aggregateType: "USER",
  aggregateId: userId,
  schemaVersion: 1,
  source: "identity-service",
  publishedAt: "2026-01-01T00:00:00Z",
  payload: {
    userId,
    email: "user@example.com",
    firstName: "Ada",
    lastName: null,
    status: "ACTIVE",
  },
};

describe("USER_REGISTERED contract", () => {
  it("is part of the shared event union", () => {
    expectTypeOf<Extract<ValidatedEvent, { eventType: "USER_REGISTERED" }>>()
      .toExtend<UserRegisteredEvent>();
    expect(UserRegisteredEventSchema.parse(registered)).toEqual(registered);
    expect(EventSchema.parse(registered)).toEqual(registered);
  });

  it("strips unknown payload fields such as credentials", () => {
    const parsed = EventSchema.parse({
      ...registered,
      payload: { ...registered.payload, passwordHash: "secret" },
    });
    expect(parsed.payload).not.toHaveProperty("passwordHash");
  });

  it.each([
    { aggregateId: null },
    { aggregateId: "not-a-uuid" },
    { aggregateId: "0e4a6b1c-2d3e-4f5a-8b9c-0d1e2f3a4b5c" },
    { aggregateType: "INVITATION" },
    { schemaVersion: 2 },
  ])("rejects an invalid envelope %j", (change) => {
    expect(EventSchema.safeParse({ ...registered, ...change }).success).toBe(false);
  });

  it.each([
    { userId: "user-1" },
    { email: "invalid" },
    { status: "DELETED" },
    { status: undefined },
    { firstName: undefined },
    { firstName: "x".repeat(256) },
  ])("rejects an invalid payload %j", (change) => {
    const payload = { ...registered.payload, ...change };
    expect(UserRegisteredPayloadSchema.safeParse(payload).success).toBe(false);
    expect(EventSchema.safeParse({ ...registered, payload }).success).toBe(false);
  });
});
