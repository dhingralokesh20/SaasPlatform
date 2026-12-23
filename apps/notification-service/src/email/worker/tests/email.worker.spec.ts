import crypto from "crypto";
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
    findPendingEmails: vi.fn(),
    markProcessing: vi.fn(async () => [1]),
    markSent: vi.fn(async () => [1]),
    markFailed: vi.fn(async () => [1]),
  },
}));
vi.mock("../../repositories/emailTemplate.repository", () => ({
  emailTemplateRepository: {
    findActiveByName: vi.fn(async (name: string) => TEMPLATES[name] ?? null),
  },
}));
vi.mock("../../providers/email.provider.factory", () => ({
  emailProvider: {
    send: vi.fn(async () => ({ providerMessageId: "provider-1" })),
  },
}));
vi.mock("../../../logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("../../../utils/otp-encryption.util", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../utils/otp-encryption.util")>();
  return { ...actual, decryptOtp: vi.fn(actual.decryptOtp) };
});

const TEMPLATES: Record<string, { subject: string; body: string }> = {
  otp: {
    subject: "Your verification code",
    body: "<p>Code: {{otp}}</p><p>&copy; {{year}}</p>",
  },
  "password-reset": {
    subject: "Reset your password",
    body: "<a href=\"{{resetUrl}}\">Reset</a>",
  },
};

import { processPendingEmails } from "../email.worker";
import { emailRepository } from "../../repositories/email.repository";
import { emailTemplateRepository } from "../../repositories/emailTemplate.repository";
import { emailProvider } from "../../providers/email.provider.factory";
import { logger } from "../../../logger";
import { envConfig } from "../../../config/env.config";
import { EmailType } from "../../../constants/emailConstants";
import {
  decryptOtp,
  encryptOtp,
  EncryptedOtpEnvelope,
} from "../../../utils/otp-encryption.util";

const PLAIN_OTP = "482913";

const otpEmail = (payload: Record<string, unknown>, id = "email-otp") => ({
  id,
  eventId: `event-${id}`,
  type: EmailType.OTP,
  template: "otp",
  to: "user@example.com",
  payload,
});

const queue = (...emails: Array<Record<string, unknown>>) =>
  vi.mocked(emailRepository.findPendingEmails).mockResolvedValueOnce(
    emails as never,
  );

const allLogCalls = () =>
  JSON.stringify(
    Object.values(logger).flatMap((fn) => vi.mocked(fn).mock.calls),
  );

const allRepositoryWrites = () =>
  JSON.stringify([
    vi.mocked(emailRepository.markProcessing).mock.calls,
    vi.mocked(emailRepository.markSent).mock.calls,
    vi.mocked(emailRepository.markFailed).mock.calls,
  ]);

const expectNoSensitiveValues = (
  serialised: string,
  envelope?: EncryptedOtpEnvelope,
) => {
  expect(serialised).not.toContain(PLAIN_OTP);
  expect(serialised).not.toContain(envConfig.OTP_DELIVERY_ENCRYPTION_KEY);
  if (envelope) {
    expect(serialised).not.toContain(envelope.ciphertext);
    expect(serialised).not.toContain(envelope.iv);
    expect(serialised).not.toContain(envelope.authTag);
  }
};

describe("processPendingEmails", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("OTP emails", () => {
    it("decrypts the envelope and renders the OTP with the stored year", async () => {
      const encryptedOtp = encryptOtp(PLAIN_OTP);
      queue(otpEmail({ encryptedOtp, year: "2026" }));

      await processPendingEmails();

      expect(emailProvider.send).toHaveBeenCalledWith({
        to: "user@example.com",
        subject: "Your verification code",
        html: `<p>Code: ${PLAIN_OTP}</p><p>&copy; 2026</p>`,
        text: undefined,
      });
      expect(emailRepository.markSent).toHaveBeenCalledWith(
        "email-otp",
        "provider-1",
      );
      expect(emailRepository.markFailed).not.toHaveBeenCalled();
    });

    it("decrypts after the row is claimed and immediately before rendering", async () => {
      queue(otpEmail({ encryptedOtp: encryptOtp(PLAIN_OTP) }));

      await processPendingEmails();

      const order = (fn: unknown) =>
        vi.mocked(fn as () => unknown).mock.invocationCallOrder[0];

      expect(order(emailRepository.markProcessing)).toBeLessThan(
        order(decryptOtp),
      );
      expect(order(decryptOtp)).toBeLessThan(
        order(emailTemplateRepository.findActiveByName),
      );
      expect(order(emailTemplateRepository.findActiveByName)).toBeLessThan(
        order(emailProvider.send),
      );
    });

    it("never writes the plaintext OTP back to the email record", async () => {
      const encryptedOtp = encryptOtp(PLAIN_OTP);
      const email = otpEmail({ encryptedOtp, year: "2026" });
      queue(email);

      await processPendingEmails();

      expect(email.payload).toEqual({ encryptedOtp, year: "2026" });
      expectNoSensitiveValues(allRepositoryWrites(), encryptedOtp);
    });

    it("does not log the OTP, envelope or key on success", async () => {
      const encryptedOtp = encryptOtp(PLAIN_OTP);
      queue(otpEmail({ encryptedOtp }));

      await processPendingEmails();

      expectNoSensitiveValues(allLogCalls(), encryptedOtp);
    });
  });

  describe("OTP failures fail closed", () => {
    const tamper = (envelope: EncryptedOtpEnvelope) => {
      const bytes = Buffer.from(envelope.ciphertext, "base64");
      bytes[0] ^= 0x01;
      return { ...envelope, ciphertext: bytes.toString("base64") };
    };

    it.each<[string, () => Record<string, unknown>, string]>([
      [
        "encrypted with a different key",
        () => ({
          encryptedOtp: encryptOtp(PLAIN_OTP, crypto.randomBytes(32)),
        }),
        "Failed to decrypt OTP",
      ],
      [
        "with a tampered ciphertext",
        () => ({ encryptedOtp: tamper(encryptOtp(PLAIN_OTP)) }),
        "Failed to decrypt OTP",
      ],
      [
        "with a legacy plaintext otp",
        () => ({ otp: PLAIN_OTP }),
        "Invalid OTP envelope",
      ],
      [
        "with both a legacy otp and a broken envelope",
        () => ({ otp: PLAIN_OTP, encryptedOtp: { version: 1 } }),
        "Invalid OTP envelope",
      ],
      ["with no envelope", () => ({}), "Invalid OTP envelope"],
      ["with a null envelope", () => ({ encryptedOtp: null }), "Invalid OTP envelope"],
      [
        "with a string envelope",
        () => ({ encryptedOtp: "not-an-envelope" }),
        "Invalid OTP envelope",
      ],
      [
        "with an unsupported envelope version",
        () => ({ encryptedOtp: { ...encryptOtp(PLAIN_OTP), version: 2 } }),
        "Unsupported OTP envelope version",
      ],
      [
        "whose decrypted value is not a numeric OTP",
        () => ({ encryptedOtp: encryptOtp("not-a-code") }),
        "Decrypted OTP is invalid",
      ],
    ])("does not send an OTP email %s", async (_, payload, expectedError) => {
      const builtPayload = payload();
      queue(otpEmail(builtPayload));

      await processPendingEmails();

      expect(emailProvider.send).not.toHaveBeenCalled();
      expect(emailRepository.markSent).not.toHaveBeenCalled();
      expect(emailRepository.markFailed).toHaveBeenCalledWith(
        "email-otp",
        expectedError,
      );

      const envelope = builtPayload.encryptedOtp as
        | EncryptedOtpEnvelope
        | undefined;
      const safeEnvelope =
        envelope && typeof envelope === "object" && "ciphertext" in envelope
          ? envelope
          : undefined;
      expectNoSensitiveValues(allLogCalls(), safeEnvelope);
      expectNoSensitiveValues(allRepositoryWrites(), safeEnvelope);
    });

    it("keeps processing the rest of the batch after an OTP failure", async () => {
      queue(otpEmail({ otp: PLAIN_OTP }, "email-legacy"), {
        id: "email-reset",
        eventId: "event-reset",
        type: EmailType.PASSWORD_RESET,
        template: "password-reset",
        to: "user@example.com",
        payload: { resetUrl: "https://app.example.com/reset" },
      });

      await processPendingEmails();

      expect(emailRepository.markFailed).toHaveBeenCalledWith(
        "email-legacy",
        "Invalid OTP envelope",
      );
      expect(emailProvider.send).toHaveBeenCalledTimes(1);
      expect(emailRepository.markSent).toHaveBeenCalledWith(
        "email-reset",
        "provider-1",
      );
    });
  });

  describe("non-OTP emails", () => {
    it("renders the stored payload unchanged without decrypting", async () => {
      const payload = { resetUrl: "https://app.example.com/reset?token=abc" };
      queue({
        id: "email-reset",
        eventId: "event-reset",
        type: EmailType.PASSWORD_RESET,
        template: "password-reset",
        to: "user@example.com",
        payload,
      });

      await processPendingEmails();

      expect(decryptOtp).not.toHaveBeenCalled();
      expect(emailProvider.send).toHaveBeenCalledWith({
        to: "user@example.com",
        subject: "Reset your password",
        html: '<a href="https://app.example.com/reset?token=abc">Reset</a>',
        text: undefined,
      });
      expect(emailRepository.markSent).toHaveBeenCalledWith(
        "email-reset",
        "provider-1",
      );
    });

    it("does not treat an otp field on a non-OTP email as special", async () => {
      queue({
        id: "email-reset",
        eventId: "event-reset",
        type: EmailType.PASSWORD_RESET,
        template: "password-reset",
        to: "user@example.com",
        payload: { resetUrl: "https://app.example.com/reset", otp: "x" },
      });

      await processPendingEmails();

      expect(decryptOtp).not.toHaveBeenCalled();
      expect(emailRepository.markSent).toHaveBeenCalled();
    });
  });
});
