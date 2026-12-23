import type { EachMessageHandler, EachMessagePayload } from "kafkajs";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { startIdentityConsumer } from "../identity.consumer";
import { startworkspaceConsumer } from "../workspace.consumer";
import { PermanentEventError } from "../eventMessage";
import { logger } from "../../logger";
import { handleOtpRequested } from "../../handlers/identity/otp.handler";
import { handlePasswordResetRequested } from "../../handlers/identity/passwordReset.handler";
import { handleInvitationCreated } from "../../handlers/workspace/invitation.handler";

const run = vi.hoisted(() => vi.fn<(options: { eachMessage: EachMessageHandler }) => void>());
vi.mock("../../kafka/kafka.consumer", () => ({
  createConsumer: () => ({ subscribe: vi.fn(), run }),
  connectConsumer: vi.fn(),
  disconnectConsumer: vi.fn(),
}));
vi.mock("../../logger", () => ({ logger: { info: vi.fn(), error: vi.fn() } }));
vi.mock("../../handlers/identity/otp.handler", () => ({ handleOtpRequested: vi.fn() }));
vi.mock("../../handlers/identity/passwordReset.handler", () => ({
  handlePasswordResetRequested: vi.fn(),
}));
vi.mock("../../handlers/workspace/invitation.handler", () => ({
  handleInvitationCreated: vi.fn(),
}));

const email = "user@example.com";
const reset = {
  eventId: "event-1",
  eventType: "PASSWORD_RESET_REQUESTED",
  aggregateId: null,
  aggregateType: "USER",
  source: "identity-service",
  schemaVersion: 1,
  publishedAt: "2026-01-01T00:00:00Z",
  payload: { email, year: "2026", resetUrl: "https://example.com/reset" },
};
const otp = {
  ...reset,
  eventType: "OTP_REQUESTED",
  payload: {
    email,
    year: "2026",
    encryptedOtp: {
      version: 1,
      algorithm: "aes-256-gcm",
      keyVersion: 1,
      iv: "AAAAAAAAAAAAAAAA",
      authTag: "AAAAAAAAAAAAAAAAAAAAAA==",
      ciphertext: "MTIzNDU2",
    },
  },
};
const invitation = {
  ...reset,
  eventType: "INVITATION_CREATED",
  aggregateType: "INVITATION",
  aggregateId: "inv-1",
  source: "workspace-service",
  payload: {
    email,
    invitationId: "inv-1",
    organizationId: "org-1",
    invitedBy: "user-1",
    invitationUrl: "https://example.com/join",
    expiresAt: "2026-01-02T00:00:00Z",
  },
};

const encode = (input: unknown) => Buffer.from(JSON.stringify(input));
const callbacks = new Map<string, EachMessageHandler>();
beforeAll(async () => {
  await startIdentityConsumer();
  callbacks.set("identity", run.mock.lastCall![0].eachMessage);
  await startworkspaceConsumer();
  callbacks.set("workspace", run.mock.lastCall![0].eachMessage);
});
beforeEach(() => { vi.clearAllMocks(); });

function deliver(service: string, value: Buffer | null) {
  return callbacks.get(service)!({
    topic: service + ".events",
    partition: 0,
    message: { offset: "17", value },
  } as EachMessagePayload);
}

describe("notification Kafka consumers and routers", () => {
  it.each([
    ["identity", reset, handlePasswordResetRequested],
    ["identity", otp, handleOtpRequested],
    ["workspace", invitation, handleInvitationCreated],
  ] as const)("routes validated %s events to the correct handler %#", async (service, event, handler) => {
    await deliver(service, encode({ ...event, extra: "discarded by schema" }));
    expect(handler).toHaveBeenCalledExactlyOnceWith(event);
  });

  for (const service of ["identity", "workspace"]) {
    const event = service === "identity" ? reset : invitation;
    const wrongTopic = service === "identity" ? invitation : reset;
    describe(service, () => {
      it.each([
        ["tombstone", null, "null_value"],
        ["malformed JSON", Buffer.from('{"secret":'), "malformed_json"],
        ["JSON null", encode(null), "invalid_event"],
        ["unknown type", encode({ ...event, eventType: "UNKNOWN" }), "invalid_event"],
        ["future version", encode({ ...event, schemaVersion: 2 }), "invalid_event"],
        ["legacy version", encode({ ...event, schemaVersion: undefined, version: 1 }), "invalid_event"],
        ["missing payload", encode({ ...event, payload: undefined }), "invalid_event"],
        ["wrong topic", encode(wrongTopic), "unsupported_route"],
      ] as const)("rejects %s without acknowledging", async (_, value, reason) => {
        await expect(deliver(service, value)).rejects.toEqual(new PermanentEventError(reason));
        expect(logger.error).toHaveBeenCalledWith("Kafka event processing failed", {
          topic: service + ".events", partition: 0, offset: "17",
          classification: "permanent", reason,
        });
        expect(handleOtpRequested).not.toHaveBeenCalled();
        expect(handlePasswordResetRequested).not.toHaveBeenCalled();
        expect(handleInvitationCreated).not.toHaveBeenCalled();
      });

      it("propagates the original transient failure", async () => {
        const failure = new Error("database unavailable");
        const handler = service === "identity" ? handlePasswordResetRequested : handleInvitationCreated;
        vi.mocked(handler).mockRejectedValueOnce(failure);
        await expect(deliver(service, encode(event))).rejects.toBe(failure);
        expect(logger.error).toHaveBeenCalledWith(
          expect.any(String), expect.objectContaining({ classification: "transient" }),
        );
      });
    });
  }

  it("rejects plaintext legacy OTPs before the handler can skip them", async () => {
    const payload = { email, year: "2026", otp: "123456" };
    await expect(deliver("identity", encode({ ...otp, payload }))).rejects.toBeInstanceOf(PermanentEventError);
    expect(handleOtpRequested).not.toHaveBeenCalled();
  });
});
