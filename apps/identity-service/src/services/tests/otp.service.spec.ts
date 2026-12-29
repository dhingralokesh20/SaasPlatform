import { describe, it, expect, beforeEach, vi } from "vitest";

/**
 * In-memory stand-ins for the OTP table, the outbox and Redis. Writes made
 * inside sequelize.transaction(cb) are only applied if the callback resolves,
 * mirroring a managed Sequelize transaction's commit/rollback.
 */
const db = vi.hoisted(() => {
  type FakeTransaction = { pendingWrites: Array<() => void> };
  type OtpRow = Record<string, unknown> & { id: string; status: string };

  const otps = new Map<string, OtpRow>();
  const outbox: Array<Record<string, any>> = [];
  const redisStore = new Map<string, string>();
  let idCounter = 0;

  const write = (transaction: FakeTransaction | undefined, apply: () => void) => {
    if (transaction) transaction.pendingWrites.push(apply);
    else apply();
  };

  return {
    otps,
    outbox,
    redisStore,
    reset() {
      otps.clear();
      outbox.length = 0;
      redisStore.clear();
      idCounter = 0;
    },
    transaction: vi.fn(async (callback: (t: FakeTransaction) => unknown) => {
      const transaction: FakeTransaction = { pendingWrites: [] };
      const result = await callback(transaction);
      transaction.pendingWrites.forEach((apply) => apply());
      return result;
    }),
    otpRepository: {
      create: vi.fn(
        async (
          data: Record<string, unknown>,
          options?: { transaction?: FakeTransaction },
        ) => {
          const row = { ...data, id: `otp-${++idCounter}` } as OtpRow;
          write(options?.transaction, () => otps.set(row.id, row));
          return row;
        },
      ),
      updateStatus: vi.fn(
        async (id: string, status: string, extra?: Record<string, unknown>) => {
          const row = otps.get(id);
          if (row) Object.assign(row, { status }, extra);
        },
      ),
      findActiveByEmailAndType: vi.fn(async (email: string, type: string) =>
        [...otps.values()].find(
          (row) =>
            row.email === email && row.type === type && row.status === "ACTIVE",
        ) ?? null,
      ),
    },
    outboxEventService: {
      createEvent: vi.fn(
        async (
          event: Record<string, any>,
          options?: { transaction?: FakeTransaction },
        ) => {
          write(options?.transaction, () => outbox.push(event));
        },
      ),
    },
    redis: {
      set: vi.fn(async (key: string, value: string) => {
        redisStore.set(key, value);
        return "OK";
      }),
      get: vi.fn(async (key: string) => redisStore.get(key) ?? null),
      del: vi.fn(async (...keys: string[]) => {
        keys.forEach((key) => redisStore.delete(key));
        return keys.length;
      }),
      incr: vi.fn(async (key: string) => {
        const next = Number(redisStore.get(key) ?? 0) + 1;
        redisStore.set(key, String(next));
        return next;
      }),
      expire: vi.fn(async () => 1),
      ttl: vi.fn(async () => -2),
    },
  };
});

vi.mock("../../db/sequelize", () => ({
  sequelize: { transaction: db.transaction },
}));
vi.mock("../../repositories/otp.repository", () => ({
  otpRepository: db.otpRepository,
}));
vi.mock("../outboxEvent.service", () => ({
  outboxEventService: db.outboxEventService,
}));
vi.mock("../../redis", () => ({ redis: db.redis }));
vi.mock("../rateLimit.service", () => ({
  rateLimitService: {
    consume: vi.fn(async () => ({ allowed: true, retryAfterSeconds: 0 })),
  },
}));
vi.mock("@worksphere/shared-contracts", () => ({
  EventTypes: { OTP_REQUESTED: "OTP_REQUESTED" },
  AggregateTypes: { USER: "USER" },
}));
vi.mock("../../config/env.config", async () => {
  const { randomBytes } = await import("crypto");

  return {
    envConfig: {
      NODE_ENV: "test",
      OTP_DELIVERY_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    },
  };
});

// Real implementations, wrapped so individual tests can fix or fail them.
vi.mock("../../utils/otp.util", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../utils/otp.util")>();
  return { ...actual, generateNumericOtp: vi.fn(actual.generateNumericOtp) };
});
vi.mock("../../utils/otp-encryption.util", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../utils/otp-encryption.util")>();
  return { ...actual, encryptOtp: vi.fn(actual.encryptOtp) };
});

import { OtpService } from "../otp.service";
import { OtpStatus, OtpType } from "../../constants/otpConstants";
import { AppError } from "../../errors/AppError";
import { ErrorCode } from "../../errors/ErrorConfig";
import { generateNumericOtp, hashOtp } from "../../utils/otp.util";
import { decryptOtp, encryptOtp } from "../../utils/otp-encryption.util";
import { OtpKey } from "../../utils/redisKeys";
import type { OtpRequestedEvent } from "@worksphere/shared-contracts";

const EMAIL = "user@example.com";
const TYPE = OtpType.LOGIN_MFA;
const PLAIN_OTP = "482913";

const expectAppError = async (promise: Promise<unknown>, code: string) => {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
};

describe("OtpService", () => {
  let otpService: OtpService;

  beforeEach(() => {
    db.reset();
    vi.clearAllMocks();
    vi.mocked(generateNumericOtp).mockReturnValueOnce(PLAIN_OTP);
    otpService = new OtpService();
  });

  describe("generateOtp outbox payload", () => {
    it("stores an encrypted envelope that decrypts to the generated OTP", async () => {
      await otpService.generateOtp({ email: EMAIL, type: TYPE });

      expect(db.outbox).toHaveLength(1);
      const [event] = db.outbox;

      expect(event).toMatchObject({
        eventType: "OTP_REQUESTED",
        aggregateType: "USER",
        aggregateId: "otp-1",
      });
      expect(event.payload).toEqual({
        email: EMAIL,
        encryptedOtp: {
          version: 1,
          algorithm: "aes-256-gcm",
          keyVersion: 1,
          iv: expect.any(String),
          authTag: expect.any(String),
          ciphertext: expect.any(String),
        },
        year: String(new Date().getFullYear()),
      });
      expect(decryptOtp(event.payload.encryptedOtp)).toBe(PLAIN_OTP);
    });

    it("emits the event and aggregate types declared by the shared contract", async () => {
      await otpService.generateOtp({ email: EMAIL, type: TYPE });

      // Typed against the contract: fails to compile if the contract drifts.
      const contract: Pick<OtpRequestedEvent, "eventType" | "aggregateType"> = {
        eventType: "OTP_REQUESTED",
        aggregateType: "USER",
      };
      expect(db.outbox[0]).toMatchObject(contract);
    });

    it("never puts the plaintext OTP in the outbox payload", async () => {
      await otpService.generateOtp({ email: EMAIL, type: TYPE });

      const { payload } = db.outbox[0];
      const { iv, authTag, ciphertext } = payload.encryptedOtp;

      expect(payload).not.toHaveProperty("otp");
      expect(JSON.stringify(payload)).not.toContain(PLAIN_OTP);
      for (const field of [iv, authTag, ciphertext]) {
        expect(Buffer.from(field, "base64").includes(PLAIN_OTP)).toBe(false);
      }
    });

    it("creates the outbox event in the same transaction as the OTP row", async () => {
      await otpService.generateOtp({ email: EMAIL, type: TYPE });

      const [, createOptions] = db.otpRepository.create.mock.calls[0];
      const [, outboxOptions] = db.outboxEventService.createEvent.mock.calls[0];

      expect(db.transaction).toHaveBeenCalledTimes(1);
      expect(outboxOptions?.transaction).toBeDefined();
      expect(outboxOptions?.transaction).toBe(createOptions?.transaction);
    });

    it("still stores only the OTP hash for verification", async () => {
      await otpService.generateOtp({ email: EMAIL, type: TYPE });

      const otpRow = db.otps.get("otp-1")!;
      expect(otpRow.otpHash).toBe(hashOtp(PLAIN_OTP));
      expect(otpRow.status).toBe(OtpStatus.ACTIVE);
      expect(JSON.stringify(otpRow)).not.toContain(PLAIN_OTP);

      expect(JSON.parse(db.redisStore.get(OtpKey(TYPE, EMAIL))!)).toEqual({
        otpHash: hashOtp(PLAIN_OTP),
      });
    });

    it("does not log the OTP outside development", async () => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});

      await otpService.generateOtp({ email: EMAIL, type: TYPE });

      expect(log).not.toHaveBeenCalled();
      log.mockRestore();
    });
  });

  describe("generateOtp failures", () => {
    it("writes nothing if encryption fails", async () => {
      vi.mocked(encryptOtp).mockImplementationOnce(() => {
        throw new Error("encryption failed");
      });

      await expect(
        otpService.generateOtp({ email: EMAIL, type: TYPE }),
      ).rejects.toThrow("encryption failed");

      expect(db.transaction).not.toHaveBeenCalled();
      expect(db.otps.size).toBe(0);
      expect(db.outbox).toHaveLength(0);
      expect(db.redis.set).not.toHaveBeenCalled();
    });

    it("rolls back the OTP row if outbox creation fails", async () => {
      db.outboxEventService.createEvent.mockRejectedValueOnce(
        new Error("outbox insert failed"),
      );

      await expect(
        otpService.generateOtp({ email: EMAIL, type: TYPE }),
      ).rejects.toThrow("outbox insert failed");

      expect(db.otpRepository.create).toHaveBeenCalledTimes(1);
      expect(db.otps.size).toBe(0);
      expect(db.outbox).toHaveLength(0);
      expect(db.redis.set).not.toHaveBeenCalled();
      expect(db.otpRepository.updateStatus).not.toHaveBeenCalled();
    });
  });

  describe("verifyOtp", () => {
    beforeEach(async () => {
      await otpService.generateOtp({ email: EMAIL, type: TYPE });
    });

    it("verifies the generated plaintext OTP", async () => {
      await expect(
        otpService.verifyOtp({ email: EMAIL, type: TYPE, otp: PLAIN_OTP }),
      ).resolves.toEqual({ verified: true });

      expect(db.otps.get("otp-1")!.status).toBe(OtpStatus.VERIFIED);
      expect(db.redisStore.has(OtpKey(TYPE, EMAIL))).toBe(false);
    });

    it("does not accept the encrypted envelope in place of the OTP", async () => {
      const { ciphertext } = db.outbox[0].payload.encryptedOtp;

      await expectAppError(
        otpService.verifyOtp({ email: EMAIL, type: TYPE, otp: ciphertext }),
        ErrorCode.INVALID_OTP,
      );
    });

    it("rejects a wrong OTP and locks after the maximum attempts", async () => {
      for (let attempt = 1; attempt < 5; attempt++) {
        await expectAppError(
          otpService.verifyOtp({ email: EMAIL, type: TYPE, otp: "000000" }),
          ErrorCode.INVALID_OTP,
        );
      }

      await expectAppError(
        otpService.verifyOtp({ email: EMAIL, type: TYPE, otp: "000000" }),
        ErrorCode.OTP_LOCKED,
      );
      expect(db.otps.get("otp-1")!.status).toBe(OtpStatus.LOCKED);
    });

    it("rejects verification once the OTP has expired from Redis", async () => {
      db.redisStore.delete(OtpKey(TYPE, EMAIL));

      await expectAppError(
        otpService.verifyOtp({ email: EMAIL, type: TYPE, otp: PLAIN_OTP }),
        ErrorCode.OTP_EXPIRED,
      );
    });
  });
});
