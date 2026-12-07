import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("../../../config/env.config", async () => {
  const { randomBytes } = await import("crypto");

  return {
    envConfig: {
      OTP_DELIVERY_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    },
  };
});
vi.mock("../../../email/services/email.service", () => ({
  emailService: { sendOtpEmail: vi.fn(async () => ({})) },
}));
vi.mock("../../../logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("../../../utils/otp-encryption.util", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../utils/otp-encryption.util")>();
  return { ...actual, decryptOtp: vi.fn(actual.decryptOtp) };
});

import { handleOtpRequested } from "../otp.handler";
import { emailService } from "../../../email/services/email.service";
import { logger } from "../../../logger";
import { decryptOtp, encryptOtp } from "../../../utils/otp-encryption.util";

const PLAIN_OTP = "482913";

const allLogCalls = () =>
  JSON.stringify(
    Object.values(logger).flatMap((fn) => vi.mocked(fn).mock.calls),
  );

describe("handleOtpRequested", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("forwards the encrypted envelope to the email service without decrypting", async () => {
    const encryptedOtp = encryptOtp(PLAIN_OTP);

    await handleOtpRequested({
      eventId: "event-1",
      payload: { email: "user@example.com", encryptedOtp, year: "2026" },
    });

    expect(emailService.sendOtpEmail).toHaveBeenCalledWith({
      eventId: "event-1",
      email: "user@example.com",
      encryptedOtp,
      year: "2026",
    });
    expect(decryptOtp).not.toHaveBeenCalled();
  });

  it("does not log the envelope or the OTP", async () => {
    const encryptedOtp = encryptOtp(PLAIN_OTP);

    await handleOtpRequested({
      eventId: "event-1",
      payload: { email: "user@example.com", encryptedOtp, year: "2026" },
    });

    const logs = allLogCalls();
    expect(logs).not.toContain(PLAIN_OTP);
    expect(logs).not.toContain(encryptedOtp.ciphertext);
    expect(logs).not.toContain(encryptedOtp.iv);
    expect(logs).not.toContain(encryptedOtp.authTag);
  });

  it.each([
    ["a legacy plaintext otp", { otp: PLAIN_OTP }],
    ["no OTP at all", {}],
    ["a null encryptedOtp", { encryptedOtp: null }],
    ["a string encryptedOtp", { encryptedOtp: PLAIN_OTP }],
  ])("skips an event with %s without queuing or logging it", async (_, extra) => {
    await handleOtpRequested({
      eventId: "event-legacy",
      payload: { email: "user@example.com", year: "2026", ...extra },
    });

    expect(emailService.sendOtpEmail).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      "Skipping OTP request without encrypted OTP",
      { eventId: "event-legacy" },
    );
    expect(allLogCalls()).not.toContain(PLAIN_OTP);
  });
});
