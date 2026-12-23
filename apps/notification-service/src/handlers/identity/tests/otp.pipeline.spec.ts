import { describe, it, expect, beforeEach, vi } from "vitest";

/**
 * End-to-end through notification-service with only the edges faked:
 * real handler → real email service → in-memory email table → real worker →
 * real template rendering → fake provider.
 */
const store = vi.hoisted(() => {
  const emails: Array<Record<string, any>> = [];
  let idCounter = 0;

  return {
    emails,
    reset() {
      emails.length = 0;
      idCounter = 0;
    },
    emailRepository: {
      createIfNotExists: vi.fn(async (data: Record<string, any>) => {
        // Round-trip through JSON like the DB's JSON column.
        const row = JSON.parse(
          JSON.stringify({ ...data, id: `email-${++idCounter}` }),
        );
        emails.push(row);
        return row;
      }),
      findPendingEmails: vi.fn(async () =>
        emails
          .filter((row) => row.status === "PENDING")
          .map((row) => JSON.parse(JSON.stringify(row))),
      ),
      markProcessing: vi.fn(async (id: string) => {
        emails.find((row) => row.id === id)!.status = "PROCESSING";
      }),
      markSent: vi.fn(async (id: string) => {
        emails.find((row) => row.id === id)!.status = "SENT";
      }),
      markFailed: vi.fn(async (id: string, error: string) => {
        Object.assign(emails.find((row) => row.id === id)!, {
          status: "FAILED",
          lastError: error,
        });
      }),
    },
  };
});

vi.mock("../../../config/env.config", async () => {
  const { randomBytes } = await import("crypto");

  return {
    envConfig: {
      OTP_DELIVERY_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    },
  };
});
vi.mock("../../../email/repositories/email.repository", () => ({
  emailRepository: store.emailRepository,
}));
vi.mock("../../../email/repositories/emailTemplate.repository", () => ({
  emailTemplateRepository: {
    findActiveByName: vi.fn(async (name: string) =>
      name === "otp"
        ? {
            subject: "Your verification code",
            body: "<p>Code: {{otp}}</p><p>&copy; {{year}} Worksphere</p>",
          }
        : null,
    ),
  },
}));
vi.mock("../../../email/providers/email.provider.factory", () => ({
  emailProvider: {
    send: vi.fn(async () => ({ providerMessageId: "provider-1" })),
  },
}));
vi.mock("../../../logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { handleOtpRequested } from "../otp.handler";
import { processPendingEmails } from "../../../email/worker/email.worker";
import { emailProvider } from "../../../email/providers/email.provider.factory";
import { encryptOtp } from "../../../utils/otp-encryption.util";

const PLAIN_OTP = "482913";

describe("OTP_REQUESTED delivery pipeline", () => {
  beforeEach(() => {
    store.reset();
    vi.clearAllMocks();
  });

  it("carries year through to the rendered email without persisting the OTP", async () => {
    const encryptedOtp = encryptOtp(PLAIN_OTP);

    await handleOtpRequested({
      eventId: "event-1",
      eventType: "OTP_REQUESTED",
      aggregateType: "USER",
      payload: { email: "user@example.com", encryptedOtp, year: "2026" },
    });

    // Persisted queue row: envelope + year, never plaintext.
    expect(store.emails).toHaveLength(1);
    expect(store.emails[0].payload).toEqual({ encryptedOtp, year: "2026" });
    expect(JSON.stringify(store.emails[0])).not.toContain(PLAIN_OTP);

    await processPendingEmails();

    expect(emailProvider.send).toHaveBeenCalledWith({
      to: "user@example.com",
      subject: "Your verification code",
      html: `<p>Code: ${PLAIN_OTP}</p><p>&copy; 2026 Worksphere</p>`,
      text: undefined,
    });

    // After sending, the stored row is unchanged apart from its status.
    expect(store.emails[0].status).toBe("SENT");
    expect(store.emails[0].payload).toEqual({ encryptedOtp, year: "2026" });
    expect(JSON.stringify(store.emails[0])).not.toContain(PLAIN_OTP);
  });
});
