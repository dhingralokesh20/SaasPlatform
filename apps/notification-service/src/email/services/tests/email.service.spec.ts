import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("../../../config/env.config", async () => {
  const { randomBytes } = await import("crypto");

  return {
    envConfig: {
      OTP_DELIVERY_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    },
  };
});
vi.mock("../../repositories/email.repository", () => ({
  emailRepository: {
    createIfNotExists: vi.fn(async (data: Record<string, unknown>) => ({
      id: "email-1",
      ...data,
    })),
  },
}));

import { emailService } from "../email.service";
import { emailRepository } from "../../repositories/email.repository";
import { EmailStatus, EmailType } from "../../../constants/emailConstants";
import { encryptOtp } from "../../../utils/otp-encryption.util";

const PLAIN_OTP = "482913";

describe("EmailService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("sendOtpEmail", () => {
    it("persists the encrypted envelope and year only", async () => {
      const encryptedOtp = encryptOtp(PLAIN_OTP);

      await emailService.sendOtpEmail({
        eventId: "event-1",
        email: "user@example.com",
        encryptedOtp,
        year: "2026",
      });

      expect(emailRepository.createIfNotExists).toHaveBeenCalledWith({
        eventId: "event-1",
        type: EmailType.OTP,
        to: "user@example.com",
        template: "otp",
        payload: { encryptedOtp, year: "2026" },
        metadata: { source: "identity-service" },
        status: EmailStatus.PENDING,
      });
    });

    it("never persists the plaintext OTP", async () => {
      await emailService.sendOtpEmail({
        eventId: "event-1",
        email: "user@example.com",
        encryptedOtp: encryptOtp(PLAIN_OTP),
        year: "2026",
      });

      const [persisted] = vi.mocked(emailRepository.createIfNotExists).mock.calls[0];
      expect(persisted.payload).not.toHaveProperty("otp");
      expect(JSON.stringify(persisted)).not.toContain(PLAIN_OTP);
    });
  });

  describe("non-OTP emails", () => {
    it("queues password reset emails unchanged", async () => {
      await emailService.sendPasswordResetEmail({
        eventId: "event-2",
        email: "user@example.com",
        resetUrl: "https://app.example.com/reset?token=abc",
      });

      expect(emailRepository.createIfNotExists).toHaveBeenCalledWith({
        eventId: "event-2",
        type: EmailType.PASSWORD_RESET,
        to: "user@example.com",
        template: "password-reset",
        payload: { resetUrl: "https://app.example.com/reset?token=abc" },
        metadata: { source: "identity-service" },
        status: EmailStatus.PENDING,
      });
    });

    it("queues invitation emails unchanged", async () => {
      await emailService.sendInvitationEmail({
        eventId: "event-3",
        email: "user@example.com",
        invitationUrl: "https://app.example.com/invite/xyz",
        expiresAt: "2026-12-31T00:00:00.000Z",
      });

      expect(emailRepository.createIfNotExists).toHaveBeenCalledWith({
        eventId: "event-3",
        type: EmailType.INVITE,
        to: "user@example.com",
        template: "invitation",
        payload: {
          invitationUrl: "https://app.example.com/invite/xyz",
          expiresAt: "2026-12-31T00:00:00.000Z",
          year: String(new Date().getFullYear()),
        },
        metadata: { source: "workspace-service" },
        status: EmailStatus.PENDING,
      });
    });
  });
});
