import { describe, it, expect, beforeEach, vi } from "vitest";
import { UniqueConstraintError } from "sequelize";
import { UserRegisteredEventSchema } from "@worksphere/shared-contracts";

/**
 * Registration writes the user, its first session and the USER_REGISTERED
 * outbox event in one transaction. The fakes below buffer writes per
 * transaction and only apply them on commit, so "rolled back" means nothing
 * reached the tables.
 */
const db = vi.hoisted(() => {
  type Tx = {
    commit: ReturnType<typeof vi.fn>;
    rollback: ReturnType<typeof vi.fn>;
    pending: Array<() => void>;
  };

  const users: Array<Record<string, any>> = [];
  const sessions: Array<Record<string, any>> = [];
  const outbox: Array<Record<string, any>> = [];
  const transactions: Tx[] = [];
  let counter = 0;

  const newTransaction = (): Tx => {
    const tx: Tx = {
      pending: [],
      commit: vi.fn(async () => {
        tx.pending.forEach((apply) => apply());
        tx.pending = [];
      }),
      rollback: vi.fn(async () => {
        tx.pending = [];
      }),
    };
    transactions.push(tx);
    return tx;
  };

  const stage = (options: { transaction?: Tx } | undefined, apply: () => void) => {
    if (!options?.transaction) throw new Error("write outside transaction");
    options.transaction.pending.push(apply);
  };

  return {
    users,
    sessions,
    outbox,
    transactions,
    newTransaction,
    reset() {
      users.length = 0;
      sessions.length = 0;
      outbox.length = 0;
      transactions.length = 0;
      counter = 0;
    },
    userRepository: {
      findUserByEmail: vi.fn(async (email: string) =>
        users.find((u) => u.email === email) ?? null,
      ),
      findUserByUsername: vi.fn(async (username: string) => {
        if (username === undefined) {
          // Mirrors Sequelize: WHERE parameter "username" has invalid "undefined" value
          throw new Error('WHERE parameter "username" has invalid "undefined" value');
        }
        return users.find((u) => u.username === username) ?? null;
      }),
      create: vi.fn(async (data: Record<string, any>, options?: { transaction?: Tx }) => {
        const row = {
          id: `6f1c2b8e-3d4a-4f5b-9c6d-7e8f9a0b1c${String(++counter).padStart(2, "0")}`,
          status: "ACTIVE",
          ...data,
        };
        stage(options, () => users.push(row));
        return row;
      }),
    },
    sessionRepository: {
      create: vi.fn(async (data: Record<string, any>, options?: { transaction?: Tx }) => {
        const row = { id: `session-${++counter}`, ...data };
        stage(options, () => sessions.push(row));
        return row;
      }),
      updateRefreshTokenHash: vi.fn(async () => [1]),
    },
    outboxEventService: {
      createEvent: vi.fn(async (data: Record<string, any>, options?: { transaction?: Tx }) => {
        stage(options, () => outbox.push(data));
        return data;
      }),
    },
    rateLimitService: {
      consume: vi.fn(async () => ({ allowed: true, remaining: 9, retryAfterSeconds: 0 })),
    },
  };
});

vi.mock("../../db/sequelize", () => ({
  sequelize: { transaction: vi.fn(async () => db.newTransaction()) },
}));
vi.mock("../../repositories/user.repository", () => ({
  UserRepository: vi.fn(function () {
    return db.userRepository;
  }),
}));
vi.mock("../../repositories/session.repository", () => ({
  SessionRepository: vi.fn(function () {
    return db.sessionRepository;
  }),
}));
vi.mock("../outboxEvent.service", () => ({ outboxEventService: db.outboxEventService }));
vi.mock("../rateLimit.service", () => ({ rateLimitService: db.rateLimitService }));
vi.mock("../../utils/password", () => ({
  hashPassword: vi.fn(async (password: string) => `bcrypt:${password}`),
  comparePassword: vi.fn(),
}));
vi.mock("../../utils/jwt", () => ({
  generateAccessToken: vi.fn(() => "access-token"),
  generateRefreshToken: vi.fn(() => "refresh-token"),
  verifyRefreshToken: vi.fn(),
}));
vi.mock("../../utils/refresh-token", () => ({
  hashRefreshToken: vi.fn(async (token: string) => `hash:${token}`),
  compareRefreshToken: vi.fn(),
}));
vi.mock("../../config/env.config", () => ({
  envConfig: { REFRESH_TOKEN_EXPIRY: 1000, REFRESH_TOKEN_EXPIRY_REMEMBER_ME: 2000 },
}));
vi.mock("../../config/auth.config", () => ({ authConfig: {} }));
vi.mock("../../db/models", () => ({ User: class {} }));
vi.mock("../otp.service", () => ({ OtpService: vi.fn() }));
vi.mock("../../state-machine/auth/login/loginChallengeService", () => ({
  LoginChallengeService: vi.fn(),
}));

import { AuthService } from "../auth.service";

const input = {
  email: "ada@example.com",
  password: "Secret#123",
  firstName: "Ada",
  lastName: "Lovelace",
};

describe("AuthService.registerUser", () => {
  let service: AuthService;

  beforeEach(() => {
    db.reset();
    vi.clearAllMocks();
    service = new AuthService();
  });

  it("commits the user, session and a valid USER_REGISTERED event together", async () => {
    const result = await service.registerUser({ ...input, username: "ada" }, "10.0.0.1");

    expect(db.transactions).toHaveLength(1);
    const [tx] = db.transactions;
    expect(tx.commit).toHaveBeenCalledOnce();
    expect(tx.rollback).not.toHaveBeenCalled();

    expect(db.users).toHaveLength(1);
    expect(db.sessions).toHaveLength(1);
    expect(db.outbox).toHaveLength(1);

    const user = db.users[0];
    const event = db.outbox[0];
    expect(event).toEqual({
      eventType: "USER_REGISTERED",
      aggregateType: "USER",
      aggregateId: user.id,
      payload: {
        userId: user.id,
        email: "ada@example.com",
        firstName: "Ada",
        lastName: "Lovelace",
        status: "ACTIVE",
      },
    });
    // Never leak credentials into the event stream.
    expect(JSON.stringify(event)).not.toContain("Secret#123");
    expect(JSON.stringify(event)).not.toContain("bcrypt:");

    // The published envelope validates against the shared runtime schema.
    const envelope = {
      ...event,
      eventId: "8a7b6c5d-4e3f-4a1b-9c8d-7e6f5a4b3c2d",
      schemaVersion: 1,
      source: "identity-service",
      publishedAt: "2026-01-01T00:00:00.000Z",
    };
    expect(UserRegisteredEventSchema.safeParse(envelope).success).toBe(true);

    expect(result.user).toMatchObject({ id: user.id, email: "ada@example.com" });
    expect(db.rateLimitService.consume).toHaveBeenCalledWith(
      expect.objectContaining({ key: "rate-limit:register:10.0.0.1" }),
    );
  });

  it("registers without a username and projects null names", async () => {
    await service.registerUser({ email: "noname@example.com", password: "x" });

    expect(db.userRepository.findUserByUsername).not.toHaveBeenCalled();
    expect(db.users[0]).toMatchObject({ username: null, firstName: null, lastName: null });
    expect(db.outbox[0].payload).toMatchObject({ firstName: null, lastName: null });
  });

  it("rolls back the user and session when the outbox write fails", async () => {
    db.outboxEventService.createEvent.mockRejectedValueOnce(new Error("db down"));

    await expect(service.registerUser(input)).rejects.toThrow("db down");

    const [tx] = db.transactions;
    expect(tx.rollback).toHaveBeenCalledOnce();
    expect(tx.commit).not.toHaveBeenCalled();
    expect(db.users).toHaveLength(0);
    expect(db.sessions).toHaveLength(0);
    expect(db.outbox).toHaveLength(0);
  });

  it("rolls back without an event when session creation fails", async () => {
    db.sessionRepository.create.mockRejectedValueOnce(new Error("session failed"));

    await expect(service.registerUser(input)).rejects.toThrow("session failed");
    expect(db.outboxEventService.createEvent).not.toHaveBeenCalled();
    expect(db.users).toHaveLength(0);
  });

  it("rejects an existing email before writing anything", async () => {
    await service.registerUser(input);

    await expect(service.registerUser(input)).rejects.toMatchObject({
      code: "USER_ALREADY_EXISTS",
      statusCode: 409,
    });
    expect(db.outbox).toHaveLength(1);
  });

  it.each([
    ["email", "USER_ALREADY_EXISTS"],
    ["username", "USERNAME_TAKEN"],
  ])(
    "maps a concurrent unique violation on %s to %s and rolls back",
    async (field, code) => {
      db.userRepository.create.mockRejectedValueOnce(
        new UniqueConstraintError({ fields: { [field]: "dup" } }),
      );

      await expect(service.registerUser({ ...input, username: "ada" })).rejects.toMatchObject({
        code,
        statusCode: 409,
      });
      expect(db.transactions[0].rollback).toHaveBeenCalledOnce();
      expect(db.outbox).toHaveLength(0);
    },
  );

  it("rejects registration when the client is rate limited", async () => {
    db.rateLimitService.consume.mockResolvedValueOnce({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 120,
    });

    await expect(service.registerUser(input)).rejects.toMatchObject({
      code: "RATE_LIMIT_EXCEEDED",
      data: { retryAfterSeconds: 120 },
    });
    expect(db.transactions).toHaveLength(0);
  });
});
