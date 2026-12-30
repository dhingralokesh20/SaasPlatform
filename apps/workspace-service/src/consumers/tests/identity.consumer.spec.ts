import type { EachMessagePayload } from "kafkajs";
import { describe, it, expect, beforeEach, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  consumer: { subscribe: vi.fn(), run: vi.fn() },
  applyUserRegistered: vi.fn(),
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock("../../kafka/kafka.consumer", () => ({
  createConsumer: vi.fn(() => mocks.consumer),
  connectConsumer: vi.fn(),
  disconnectConsumer: vi.fn(),
}));
vi.mock("../../services/userProjection.service", () => ({
  userProjectionService: { applyUserRegistered: mocks.applyUserRegistered },
}));
vi.mock("../../logger", () => ({ logger: mocks.logger }));

import { createConsumer } from "../../kafka/kafka.consumer";
import { identityMessageHandler, startIdentityConsumer } from "../identity.consumer";

const userId = "6f1c2b8e-3d4a-4f5b-9c6d-7e8f9a0b1c2d";
const registered = {
  eventId: "evt-1",
  eventType: "USER_REGISTERED",
  aggregateType: "USER",
  aggregateId: userId,
  schemaVersion: 1,
  source: "identity-service",
  publishedAt: "2026-01-01T00:00:00Z",
  payload: { userId, email: "ada@example.com", firstName: "Ada", lastName: "L", status: "ACTIVE" },
};
const otp = {
  ...registered,
  eventType: "OTP_REQUESTED",
  aggregateId: null,
  payload: { email: "ada@example.com" },
};

const encode = (value: unknown) => Buffer.from(JSON.stringify(value));
const deliver = (value: Buffer | null) =>
  identityMessageHandler({
    topic: "identity.events",
    partition: 0,
    heartbeat: vi.fn(),
    pause: vi.fn(),
    message: { offset: "42", value, key: null, timestamp: "0", attributes: 0, headers: {} },
  } as unknown as EachMessagePayload);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.applyUserRegistered.mockResolvedValue("CREATED");
});

describe("workspace identity consumer", () => {
  it("joins workspace-identity-service and reads identity.events from the beginning", async () => {
    await startIdentityConsumer();

    expect(createConsumer).toHaveBeenCalledWith("workspace-identity-service");
    expect(mocks.consumer.subscribe).toHaveBeenCalledWith({
      topic: "identity.events",
      fromBeginning: true,
    });
    expect(mocks.consumer.run).toHaveBeenCalledWith({ eachMessage: identityMessageHandler });
  });

  it("applies a valid USER_REGISTERED event", async () => {
    await expect(deliver(encode({ ...registered, extra: "dropped" }))).resolves.toBeUndefined();
    expect(mocks.applyUserRegistered).toHaveBeenCalledExactlyOnceWith(registered);
  });

  it.each([
    ["OTP_REQUESTED", otp],
    ["PASSWORD_RESET_REQUESTED", { ...otp, eventType: "PASSWORD_RESET_REQUESTED" }],
    ["a future identity event", { ...otp, eventType: "USER_PROFILE_UPDATED" }],
  ])("acknowledges %s without touching the projection", async (_, event) => {
    await expect(deliver(encode(event))).resolves.toBeUndefined();
    expect(mocks.applyUserRegistered).not.toHaveBeenCalled();
    expect(mocks.logger.error).not.toHaveBeenCalled();
  });

  it.each([
    ["a tombstone", null],
    ["malformed JSON", Buffer.from("{")],
    [
      "an invalid USER_REGISTERED",
      encode({ ...registered, payload: { ...registered.payload, userId: "x" } }),
    ],
    [
      "a mismatched aggregateId",
      encode({ ...registered, aggregateId: "0e4a6b1c-2d3e-4f5a-8b9c-0d1e2f3a4b5c" }),
    ],
  ])("logs and skips %s instead of blocking the partition", async (_, value) => {
    await expect(deliver(value)).resolves.toBeUndefined();
    expect(mocks.applyUserRegistered).not.toHaveBeenCalled();
    expect(mocks.logger.error).toHaveBeenCalledOnce();
  });

  it("rejects on a database failure so KafkaJS does not commit the offset", async () => {
    const failure = new Error("PostgreSQL unavailable");
    mocks.applyUserRegistered.mockRejectedValueOnce(failure);

    await expect(deliver(encode(registered))).rejects.toBe(failure);
    expect(mocks.logger.error).toHaveBeenCalledWith(
      "Identity event processing failed; offset not committed",
      expect.objectContaining({ offset: "42" }),
    );
  });

  it("processes the redelivery after a failure", async () => {
    mocks.applyUserRegistered.mockRejectedValueOnce(new Error("timeout"));

    await expect(deliver(encode(registered))).rejects.toThrow("timeout");
    await expect(deliver(encode(registered))).resolves.toBeUndefined();
    expect(mocks.applyUserRegistered).toHaveBeenCalledTimes(2);
  });
});
