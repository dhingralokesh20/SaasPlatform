import type { EachMessageHandler } from "kafkajs";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { startIdentityConsumer } from "../identity.consumer";
import { startworkspaceConsumer } from "../workspace.consumer";
import { logger } from "../../logger";
import { handleOtpRequested } from "../../handlers/identity/otp.handler";
import { handlePasswordResetRequested } from "../../handlers/identity/passwordReset.handler";
import { handleInvitationCreated } from "../../handlers/workspace/invitation.handler";
import { createRetryJob } from "../../kafka/retry.repository";
import { createConsumer } from "../../kafka/kafka.consumer";

const run = vi.hoisted(() =>
  vi.fn<(options: { eachMessage: EachMessageHandler }) => void>(),
);
vi.mock("../../kafka/kafka.consumer", () => ({
  createConsumer: vi.fn(() => ({ subscribe: vi.fn(), run })),
  connectConsumer: vi.fn(),
  disconnectConsumer: vi.fn(),
}));
vi.mock("../../logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("../../handlers/identity/otp.handler", () => ({
  handleOtpRequested: vi.fn(),
}));
vi.mock("../../handlers/identity/passwordReset.handler", () => ({
  handlePasswordResetRequested: vi.fn(),
}));
vi.mock("../../handlers/workspace/invitation.handler", () => ({
  handleInvitationCreated: vi.fn(),
}));
vi.mock("../../kafka/retry.repository", () => ({
  createRetryJob: vi.fn(),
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
const createRetryJobMock = vi.mocked(createRetryJob);
beforeAll(async () => {
  await startIdentityConsumer();
  expect(createConsumer).toHaveBeenLastCalledWith("notification-identity-service");
  callbacks.set("identity", run.mock.lastCall![0].eachMessage);
  await startworkspaceConsumer();
  expect(createConsumer).toHaveBeenLastCalledWith("notification-workspace-service");
  callbacks.set("workspace", run.mock.lastCall![0].eachMessage);
});
beforeEach(() => {
  vi.clearAllMocks();

  createRetryJobMock.mockReset();

  createRetryJobMock.mockImplementation(async ({ permanent }) => ({
    id: "retry-job-1",
    status: permanent ? "DLQ_PENDING" : "PENDING",
  } as Awaited<ReturnType<typeof createRetryJob>>));
});
function deliver(service: string, value: Buffer | null) {
  return callbacks.get(service)!({
    topic: service + ".events",
    partition: 3,
    heartbeat: vi.fn(),
    pause: vi.fn(),
    message: {
      attributes: 0,
      offset: "17",
      timestamp: "1734000000000",
      key: Buffer.from([  0, 255]),
      headers: { trace: [Buffer.from("a"), Buffer.from("b")] },
      value,
    },
  });
}

function expectPersisted(
  service: string,
  value: Buffer | null,
  permanent: boolean,
  failureCode: string,
) {
  expect(createRetryJobMock).toHaveBeenCalledExactlyOnceWith({
    consumerGroup: `notification-${service}-service`,
    permanent,
    failureCode,
    original: {
      topic: service + ".events",
      partition: 3,
      offset: "17",
      timestamp: "1734000000000",
      keyBase64: "AP8=",
      valueBase64: value?.toString("base64") ?? null,
      headers: { trace: ["YQ==", "Yg=="] },
    },
  });
}

describe("notification Kafka consumers and routers", () => {
  it.each([
    ["identity", reset, handlePasswordResetRequested],
    ["identity", otp, handleOtpRequested],
    ["workspace", invitation, handleInvitationCreated],
  ] as const)(
    "routes validated %s events to the correct handler %#",
    async (service, event, handler) => {
      await deliver(
        service,
        encode({ ...event, extra: "discarded by schema" }),
      );
      expect(handler).toHaveBeenCalledExactlyOnceWith(event);
      expect(createRetryJobMock).not.toHaveBeenCalled();
    },
  );

  for (const service of ["identity", "workspace"]) {
    const event = service === "identity" ? reset : invitation;
    const wrongTopic = service === "identity" ? invitation : reset;
    describe(service, () => {
      it.each([
        ["tombstone", null, "null_value"],
        ["malformed JSON", Buffer.from('{"secret":'), "malformed_json"],
        ["JSON null", encode(null), "invalid_event"],
        [
          "unknown type",
          encode({ ...event, eventType: "UNKNOWN" }),
          "invalid_event",
        ],
        [
          "future version",
          encode({ ...event, schemaVersion: 2 }),
          "invalid_event",
        ],
        [
          "legacy version",
          encode({ ...event, schemaVersion: undefined, version: 1 }),
          "invalid_event",
        ],
        [
          "missing payload",
          encode({ ...event, payload: undefined }),
          "invalid_event",
        ],
        ["wrong topic", encode(wrongTopic), "unsupported_route"],
      ] as const)(
        "resolves after persisting %s as permanent",
        async (_, value, reason) => {
          await expect(deliver(service, value)).resolves.toBeUndefined();
          expectPersisted(service, value, true, reason);
          expect(logger.error).toHaveBeenCalledWith(
            "Kafka event processing failed",
            {
              topic: service + ".events",
              partition: 3,
              consumerGroup: `notification-${service}-service`,
              offset: "17",
              classification: "permanent",
              reason,
            },
          );
          expect(handleOtpRequested).not.toHaveBeenCalled();
          expect(handlePasswordResetRequested).not.toHaveBeenCalled();
          expect(handleInvitationCreated).not.toHaveBeenCalled();
        },
      );

      const handler = service === "identity"
        ? handlePasswordResetRequested
        : handleInvitationCreated;

      it("resolves after persisting a transient failure", async () => {
        const value = encode(event);
        vi.mocked(handler).mockRejectedValueOnce(new Error("handler failed"));
        await expect(deliver(service, value)).resolves.toBeUndefined();
        expectPersisted(service, value, false, "processing_error");
        expect(logger.error).toHaveBeenCalledWith(
          expect.any(String),
          expect.objectContaining({ classification: "transient" }),
        );
      });

      it.each(["permanent", "transient"])(
        "propagates persistence errors to KafkaJS for %s failures",
        async (kind) => {
          const permanent = kind === "permanent";
          const value = permanent ? null : encode(event);
          if (!permanent) {
            vi.mocked(handler).mockRejectedValueOnce(new Error("handler failed"));
          }
          const failure = new Error("PostgreSQL unavailable");
          createRetryJobMock.mockRejectedValueOnce(failure);

          await expect(deliver(service, value)).rejects.toBe(failure);
          expectPersisted(service, value, permanent, permanent ? "null_value" : "processing_error");
        },
      );
    });
  }

  describe("USER_REGISTERED", () => {
    const userId = "6f1c2b8e-3d4a-4f5b-9c6d-7e8f9a0b1c2d";
    const registered = {
      ...reset,
      eventType: "USER_REGISTERED",
      aggregateId: userId,
      payload: {
        userId,
        email,
        firstName: "Ada",
        lastName: null,
        status: "ACTIVE",
      },
    };

    it("acknowledges the event on identity.events without side effects", async () => {
      await expect(deliver("identity", encode(registered))).resolves.toBeUndefined();
      expect(createRetryJobMock).not.toHaveBeenCalled();
      expect(logger.error).not.toHaveBeenCalled();
      expect(handleOtpRequested).not.toHaveBeenCalled();
      expect(handlePasswordResetRequested).not.toHaveBeenCalled();
      expect(handleInvitationCreated).not.toHaveBeenCalled();
    });

    it("still persists a malformed USER_REGISTERED as permanent", async () => {
      const value = encode({ ...registered, payload: { ...registered.payload, userId: "x" } });
      await expect(deliver("identity", value)).resolves.toBeUndefined();
      expectPersisted("identity", value, true, "invalid_event");
    });

    it("still treats USER_REGISTERED on workspace.events as an unsupported route", async () => {
      const value = encode(registered);
      await expect(deliver("workspace", value)).resolves.toBeUndefined();
      expectPersisted("workspace", value, true, "unsupported_route");
    });
  });

  it("persists legacy plaintext OTPs as permanent failures without routing", async () => {
    const payload = { email, year: "2026", otp: "123456" };
    const value = encode({ ...otp, payload });
    await expect(deliver("identity", value)).resolves.toBeUndefined();
    expectPersisted("identity", value, true, "invalid_event");
    expect(handleOtpRequested).not.toHaveBeenCalled();
  });
});
