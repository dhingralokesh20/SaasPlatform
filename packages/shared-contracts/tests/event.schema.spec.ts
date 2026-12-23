import { describe, expect, expectTypeOf, it } from "vitest";
import {
  EventSchema,
  InvitationCreatedEventSchema,
  OtpRequestedEventSchema,
  PasswordResetRequestedEventSchema,
  type InvitationCreatedEvent,
  type OtpRequestedEvent,
  type PasswordResetRequestedEvent,
  type ValidatedEvent,
} from "../src";

const metadata = {
  eventId: "evt-1",
  aggregateType: "USER",
  aggregateId: null,
  schemaVersion: 1,
  source: "identity-service",
  publishedAt: "2026-01-01T00:00:00Z",
};
const email = "user@example.com";
const encryptedOtp = {
  version: 1,
  algorithm: "aes-256-gcm",
  keyVersion: 2,
  iv: "AAAAAAAAAAAAAAAA",
  authTag: "AAAAAAAAAAAAAAAAAAAAAA==",
  ciphertext: "MTIzNDU2",
};
const otp = {
  ...metadata,
  eventType: "OTP_REQUESTED",
  payload: { email, encryptedOtp, year: "2026" },
};
const reset = {
  ...metadata,
  eventType: "PASSWORD_RESET_REQUESTED",
  payload: { email, resetUrl: "http://localhost:4200/reset", year: "2026" },
};
const invitation = {
  ...metadata,
  eventType: "INVITATION_CREATED",
  aggregateType: "INVITATION",
  aggregateId: "invite-1",
  source: "workspace-service",
  payload: {
    email,
    invitationId: "invite-1",
    organizationId: "org-1",
    invitedBy: "user-1",
    invitationUrl: "https://example.com/join",
    expiresAt: "2026-01-02T00:00:00Z",
  },
};

describe("EventSchema", () => {
  it("returns events compatible with the shared contracts", () => {
    expectTypeOf<ValidatedEvent>().toExtend<
      OtpRequestedEvent | PasswordResetRequestedEvent | InvitationCreatedEvent
    >();
    expect(OtpRequestedEventSchema.parse(otp)).toEqual(otp);
    expect(PasswordResetRequestedEventSchema.parse(reset)).toEqual(reset);
    expect(InvitationCreatedEventSchema.parse(invitation)).toEqual(invitation);
  });

  for (const event of [otp, reset, invitation]) {
    it(`accepts only schema version 1 for ${event.eventType}`, () => {
      expect(EventSchema.parse(event)).toEqual(event);
      for (const schemaVersion of [undefined, "1", 0, 1.5, 2]) {
        const result = EventSchema.safeParse({ ...event, schemaVersion });
        expect(result.success).toBe(false);
      }
    });
  }

  it.each([
    { eventId: " " },
    { eventType: "UNKNOWN" },
    { aggregateType: "INVITATION" },
    { aggregateId: undefined },
    { aggregateId: "" },
    { source: "" },
    { publishedAt: "yesterday" },
    { payload: reset.payload },
  ])("rejects invalid envelope or mismatched payload %j", (change) => {
    expect(EventSchema.safeParse({ ...otp, ...change }).success).toBe(false);
  });

  it.each([
    { version: 2 },
    { keyVersion: 0 },
    { algorithm: "unknown" },
    { iv: "" },
    { ciphertext: "!" },
    { authTag: undefined },
  ])("checks OTP encryption independently %j", (change) => {
    const payload = { ...otp.payload, encryptedOtp: { ...encryptedOtp, ...change } };
    expect(EventSchema.safeParse({ ...otp, payload }).success).toBe(false);
  });

  it.each([
    [reset, { resetUrl: "ftp://example.com/reset" }],
    [reset, { resetUrl: "invalid" }],
    [reset, { year: "26" }],
    [otp, { email: "invalid" }],
    [invitation, { expiresAt: "invalid" }],
    [invitation, { invitationUrl: "invalid" }],
    [invitation, { organizationId: "" }],
    [invitation, { invitedBy: undefined }],
  ])("rejects invalid payload fields in %j with %j", (event, change) => {
    const payload = { ...event.payload, ...change };
    expect(EventSchema.safeParse({ ...event, payload }).success).toBe(false);
  });
});
