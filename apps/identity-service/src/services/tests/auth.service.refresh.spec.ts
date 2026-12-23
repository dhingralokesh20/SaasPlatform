import { describe, it, expect, beforeEach, vi } from "vitest";

/**
 * In-memory stand-in for the sessions table that mimics the Postgres
 * semantics refreshAccessToken relies on:
 *  - writes made inside a transaction are only visible after commit,
 *    and are discarded on rollback;
 *  - findActiveSessionForUpdate takes a transaction-scoped row lock
 *    (SELECT ... FOR UPDATE): a second locker waits until the first
 *    transaction finishes, then reads the latest committed row.
 */
const db = vi.hoisted(() => {
  type SessionRow = {
    id: string;
    userId: string;
    refreshTokenHash: string;
    isRevoked: boolean;
    revokedAt: Date | null;
    expiresAt: Date;
    lastUsedAt: Date | null;
  };

  class FakeTransaction {
    finished?: "commit" | "rollback";
    pendingWrites: Array<() => void> = [];
    lockReleases: Array<() => void> = [];

    commit = vi.fn(async () => {
      if (this.finished) {
        throw new Error(
          `Transaction cannot be committed because it has been finished with state: ${this.finished}`,
        );
      }
      this.pendingWrites.forEach((write) => write());
      this.finish("commit");
    });

    rollback = vi.fn(async () => {
      if (this.finished) {
        throw new Error(
          `Transaction cannot be rolled back because it has been finished with state: ${this.finished}`,
        );
      }
      this.finish("rollback");
    });

    private finish(state: "commit" | "rollback") {
      this.finished = state;
      this.pendingWrites = [];
      this.lockReleases.forEach((release) => release());
      this.lockReleases = [];
    }
  }

  const sessions = new Map<string, SessionRow>();
  const users = new Map<string, { id: string; email: string }>();
  const rowLocks = new Map<string, Promise<void>>();
  const transactions: FakeTransaction[] = [];
  const issuedTokens = new Map<string, { userId: string; sessionId: string }>();
  let tokenCounter = 0;

  const isActive = (row?: SessionRow) =>
    !!row && !row.isRevoked && row.expiresAt > new Date();

  const write = (
    transaction: FakeTransaction | undefined,
    apply: () => void,
  ) => {
    if (transaction) transaction.pendingWrites.push(apply);
    else apply();
  };

  const acquireRowLock = async (id: string, transaction: FakeTransaction) => {
    const previous = rowLocks.get(id) ?? Promise.resolve();
    let release!: () => void;
    const mine = new Promise<void>((resolve) => (release = resolve));
    rowLocks.set(
      id,
      previous.then(() => mine),
    );
    transaction.lockReleases.push(release);
    await previous;
  };

  return {
    FakeTransaction,
    sessions,
    users,
    transactions,
    issuedTokens,
    reset() {
      sessions.clear();
      users.clear();
      rowLocks.clear();
      transactions.length = 0;
      issuedTokens.clear();
      tokenCounter = 0;
    },
    issueToken(userId: string, sessionId: string) {
      const token = `refresh-token-${++tokenCounter}`;
      issuedTokens.set(token, { userId, sessionId });
      return token;
    },
    sessionRepository: {
      findActiveSession: vi.fn(async (id: string) => {
        const row = sessions.get(id);
        return isActive(row) ? { ...row! } : null;
      }),
      findActiveSessionForUpdate: vi.fn(
        async (id: string, transaction: FakeTransaction) => {
          await acquireRowLock(id, transaction);
          const row = sessions.get(id);
          return isActive(row) ? { ...row! } : null;
        },
      ),
      revokeSession: vi.fn(
        async (id: string, options?: { transaction?: FakeTransaction }) => {
          write(options?.transaction, () => {
            const row = sessions.get(id)!;
            row.isRevoked = true;
            row.revokedAt = new Date();
          });
        },
      ),
      rotateRefreshToken: vi.fn(
        async (
          id: string,
          refreshTokenHash: string,
          options?: { transaction?: FakeTransaction },
        ) => {
          write(options?.transaction, () => {
            const row = sessions.get(id)!;
            row.refreshTokenHash = refreshTokenHash;
            row.lastUsedAt = new Date();
          });
        },
      ),
    },
    userRepository: {
      findById: vi.fn(async (id: string) => users.get(id) ?? null),
    },
  };
});

vi.mock("../../db/sequelize", () => ({
  sequelize: {
    transaction: vi.fn(async () => {
      const transaction = new db.FakeTransaction();
      db.transactions.push(transaction);
      return transaction;
    }),
  },
}));

vi.mock("../../repositories/session.repository", () => ({
  SessionRepository: vi.fn(function () {
    return db.sessionRepository;
  }),
}));

vi.mock("../../repositories/user.repository", () => ({
  UserRepository: vi.fn(function () {
    return db.userRepository;
  }),
}));

vi.mock("../../utils/jwt", () => ({
  generateAccessToken: vi.fn(
    (payload: { sessionId: string }) => `access-token-${payload.sessionId}`,
  ),
  generateRefreshToken: vi.fn((payload: { userId: string; sessionId: string }) =>
    db.issueToken(payload.userId, payload.sessionId),
  ),
  verifyRefreshToken: vi.fn((token: string) => {
    const payload = db.issuedTokens.get(token);
    if (!payload) throw new Error("invalid signature");
    return payload;
  }),
}));

vi.mock("../../utils/refresh-token", () => ({
  hashRefreshToken: vi.fn(async (token: string) => `hash:${token}`),
  // Yield to the event loop so concurrent requests can interleave, as bcrypt does.
  compareRefreshToken: vi.fn(async (token: string, hash: string) => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    return hash === `hash:${token}`;
  }),
}));

// Modules below are only needed by other AuthService methods; stub them so
// importing the service doesn't require env vars, Redis or Kafka.
vi.mock("../../config/env.config", () => ({ envConfig: {} }));
vi.mock("../../config/auth.config", () => ({ authConfig: {} }));
vi.mock("../../db/models", () => ({ User: class {} }));
vi.mock("../rateLimit.service", () => ({ rateLimitService: {} }));
vi.mock("../outboxEvent.service", () => ({ outboxEventService: {} }));
vi.mock("../otp.service", () => ({ OtpService: vi.fn() }));
vi.mock("../../state-machine/auth/login/loginChallengeService", () => ({
  LoginChallengeService: vi.fn(),
}));
vi.mock("@worksphere/shared-contracts", () => ({
  EventTypes: {},
  AggregateTypes: {},
}));

import { AuthService } from "../auth.service";
import { AppError } from "../../errors/AppError";
import { ErrorCode } from "../../errors/ErrorConfig";

const USER_ID = "user-1";
const SESSION_ID = "session-1";

const seedSession = () => {
  db.users.set(USER_ID, { id: USER_ID, email: "user@example.com" });

  const refreshToken = db.issueToken(USER_ID, SESSION_ID);
  db.sessions.set(SESSION_ID, {
    id: SESSION_ID,
    userId: USER_ID,
    refreshTokenHash: `hash:${refreshToken}`,
    isRevoked: false,
    revokedAt: null,
    expiresAt: new Date(Date.now() + 60_000),
    lastUsedAt: null,
  });

  return refreshToken;
};

const expectUnauthorized = async (promise: Promise<unknown>) => {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(ErrorCode.UNAUTHORIZED);
};

describe("AuthService.refreshAccessToken", () => {
  let authService: AuthService;

  beforeEach(() => {
    db.reset();
    vi.clearAllMocks();
    authService = new AuthService();
  });

  it("rotates a valid refresh token", async () => {
    const refreshToken = seedSession();

    const result = await authService.refreshAccessToken(refreshToken);

    expect(result.accessToken).toBe(`access-token-${SESSION_ID}`);
    expect(result.refreshToken).not.toBe(refreshToken);

    const session = db.sessions.get(SESSION_ID)!;
    expect(session.refreshTokenHash).toBe(`hash:${result.refreshToken}`);
    expect(session.isRevoked).toBe(false);

    const [transaction] = db.transactions;
    expect(transaction.commit).toHaveBeenCalledTimes(1);
    expect(transaction.rollback).not.toHaveBeenCalled();
  });

  it("locks the session row inside the refresh transaction", async () => {
    const refreshToken = seedSession();

    await authService.refreshAccessToken(refreshToken);

    expect(db.sessionRepository.findActiveSessionForUpdate).toHaveBeenCalledWith(
      SESSION_ID,
      db.transactions[0],
    );
  });

  it("persists session revocation when the refresh token does not match", async () => {
    seedSession();
    // Correctly signed for the session, but not the token the session currently holds.
    const staleToken = db.issueToken(USER_ID, SESSION_ID);

    await expectUnauthorized(authService.refreshAccessToken(staleToken));

    const session = db.sessions.get(SESSION_ID)!;
    expect(session.isRevoked).toBe(true);
    expect(session.revokedAt).toBeInstanceOf(Date);

    const [transaction] = db.transactions;
    expect(transaction.finished).toBe("commit");
    expect(transaction.rollback).not.toHaveBeenCalled();
  });

  it("rejects reuse of an already rotated refresh token", async () => {
    const oldToken = seedSession();

    const { refreshToken: newToken } =
      await authService.refreshAccessToken(oldToken);

    await expectUnauthorized(authService.refreshAccessToken(oldToken));

    // Reuse is treated as theft: the whole session, including the new token, is revoked.
    expect(db.sessions.get(SESSION_ID)!.isRevoked).toBe(true);
    await expectUnauthorized(authService.refreshAccessToken(newToken));
  });

  it("does not let two concurrent refreshes both rotate the same token", async () => {
    const refreshToken = seedSession();

    const results = await Promise.allSettled([
      authService.refreshAccessToken(refreshToken),
      authService.refreshAccessToken(refreshToken),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter(
      (r): r is PromiseRejectedResult => r.status === "rejected",
    );

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(AppError);
    expect(rejected[0].reason.code).toBe(ErrorCode.UNAUTHORIZED);

    // Every transaction ended exactly once, with no rollback of committed work.
    for (const transaction of db.transactions) {
      expect(transaction.finished).toBe("commit");
      expect(transaction.rollback).not.toHaveBeenCalled();
    }
  });

  it("rejects a refresh token whose userId does not own the session", async () => {
    seedSession();
    db.users.set("user-2", { id: "user-2", email: "other@example.com" });
    const otherUserToken = db.issueToken("user-2", SESSION_ID);
    // Make the hash match so only the ownership check can reject it.
    db.sessions.get(SESSION_ID)!.refreshTokenHash = `hash:${otherUserToken}`;

    await expectUnauthorized(authService.refreshAccessToken(otherUserToken));

    expect(db.sessionRepository.rotateRefreshToken).not.toHaveBeenCalled();
    expect(db.userRepository.findById).not.toHaveBeenCalled();
    expect(db.transactions[0].finished).toBe("rollback");
  });

  it("rolls back without revoking the session on an unrelated failure", async () => {
    const refreshToken = seedSession();
    const dbError = new Error("connection reset");
    db.userRepository.findById.mockRejectedValueOnce(dbError);

    await expect(authService.refreshAccessToken(refreshToken)).rejects.toBe(
      dbError,
    );

    const session = db.sessions.get(SESSION_ID)!;
    expect(session.isRevoked).toBe(false);
    expect(session.refreshTokenHash).toBe(`hash:${refreshToken}`);
    expect(db.transactions[0].finished).toBe("rollback");

    // The untouched token still works once the transient failure is gone.
    await expect(
      authService.refreshAccessToken(refreshToken),
    ).resolves.toHaveProperty("refreshToken");
  });

  it("rolls back a partially applied rotation when the write fails", async () => {
    const refreshToken = seedSession();
    db.sessionRepository.rotateRefreshToken.mockRejectedValueOnce(
      new Error("write failed"),
    );

    await expect(authService.refreshAccessToken(refreshToken)).rejects.toThrow(
      "write failed",
    );

    const session = db.sessions.get(SESSION_ID)!;
    expect(session.isRevoked).toBe(false);
    expect(session.refreshTokenHash).toBe(`hash:${refreshToken}`);
    expect(db.transactions[0].finished).toBe("rollback");
  });
});
