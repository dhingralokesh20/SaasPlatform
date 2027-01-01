import { describe, it, expect, beforeEach, vi } from "vitest";
import type { UserRegisteredEvent } from "@worksphere/shared-contracts";

/**
 * In-memory processed_events and platform_users with PostgreSQL semantics
 * for INSERT ... ON CONFLICT DO NOTHING: rows are staged per transaction and
 * applied on commit, and an insert of a key that another open transaction
 * inserted waits for it, then conflicts only if that one committed.
 */
const db = vi.hoisted(() => {
  type Tx = { staged: Array<() => void>; releases: Array<() => void> };

  const processed = new Map<string, Record<string, unknown>>();
  const users = new Map<string, Record<string, unknown>>();
  const keyLocks = new Map<string, Promise<void>>();
  const failures: { projection?: Error } = {};

  const tick = () => new Promise((resolve) => setTimeout(resolve, 1));

  const insertIfAbsent = async (
    table: Map<string, Record<string, unknown>>,
    key: string,
    row: Record<string, unknown>,
    tx: Tx,
  ) => {
    await tick();
    const previous = keyLocks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const mine = new Promise<void>((resolve) => (release = resolve));
    keyLocks.set(key, previous.then(() => mine));
    tx.releases.push(release);
    await previous;

    if (table.has(key)) return false;
    tx.staged.push(() => table.set(key, row));
    return true;
  };

  return {
    processed,
    users,
    failures,
    reset() {
      processed.clear();
      users.clear();
      keyLocks.clear();
      delete failures.projection;
    },
    sequelize: {
      transaction: vi.fn(async (callback: (tx: Tx) => Promise<unknown>) => {
        const tx: Tx = { staged: [], releases: [] };
        try {
          const result = await callback(tx);
          tx.staged.forEach((apply) => apply());
          return result;
        } finally {
          tx.releases.forEach((release) => release());
        }
      }),
    },
    processedEventRepository: {
      recordIfAbsent: vi.fn(
        (data: { eventId: string }, options: { transaction: Tx }) =>
          insertIfAbsent(processed, `event:${data.eventId}`, data, options.transaction),
      ),
    },
    platformUserRepository: {
      createIfAbsent: vi.fn(
        async (data: { userId: string }, options: { transaction: Tx }) => {
          if (failures.projection) {
            await tick();
            throw failures.projection;
          }
          return insertIfAbsent(users, data.userId, data, options.transaction);
        },
      ),
    },
  };
});

vi.mock("../../db/sequelize", () => ({ sequelize: db.sequelize }));
vi.mock("../../repositories/processedEvent.repository", () => ({
  processedEventRepository: db.processedEventRepository,
}));
vi.mock("../../repositories/platformUserRepository", () => ({
  platformUserRepository: db.platformUserRepository,
}));

import { userProjectionService } from "../userProjection.service";

const userId = "6f1c2b8e-3d4a-4f5b-9c6d-7e8f9a0b1c2d";
const event = (eventId = "evt-1"): UserRegisteredEvent => ({
  eventId,
  eventType: "USER_REGISTERED",
  aggregateType: "USER",
  aggregateId: userId,
  schemaVersion: 1,
  source: "identity-service",
  publishedAt: "2026-01-01T00:00:00Z",
  payload: {
    userId,
    email: "Ada@Example.com",
    firstName: "Ada",
    lastName: null,
    status: "ACTIVE",
  },
});

beforeEach(() => {
  db.reset();
  vi.clearAllMocks();
});

describe("UserProjectionService.applyUserRegistered", () => {
  it("creates the projection and records the event in one transaction", async () => {
    await expect(userProjectionService.applyUserRegistered(event())).resolves.toBe("CREATED");

    expect(db.sequelize.transaction).toHaveBeenCalledOnce();
    expect(db.users.get(userId)).toEqual({
      userId,
      email: "ada@example.com",
      firstName: "Ada",
      lastName: null,
      status: "ACTIVE",
    });
    // The inbox stores identifiers only, never the payload.
    expect(db.processed.get("event:evt-1")).toEqual({
      eventId: "evt-1",
      eventType: "USER_REGISTERED",
      aggregateId: userId,
      source: "identity-service",
    });
  });

  it("treats a Kafka redelivery of the same eventId as a no-op", async () => {
    await userProjectionService.applyUserRegistered(event());
    db.users.get(userId)!.firstName = "Changed later";

    await expect(userProjectionService.applyUserRegistered(event())).resolves.toBe(
      "DUPLICATE_EVENT",
    );
    expect(db.platformUserRepository.createIfAbsent).toHaveBeenCalledOnce();
    expect(db.users.get(userId)!.firstName).toBe("Changed later");
  });

  it("does not overwrite an existing (newer) projection", async () => {
    db.users.set(userId, { userId, email: "ada@example.com", status: "SUSPENDED" });

    await expect(userProjectionService.applyUserRegistered(event("evt-2"))).resolves.toBe(
      "ALREADY_PROJECTED",
    );
    expect(db.users.get(userId)!.status).toBe("SUSPENDED");
    expect(db.processed.has("event:evt-2")).toBe(true);
  });

  it("rolls back the inbox row when the projection write fails, so redelivery retries", async () => {
    db.failures.projection = new Error("connection terminated");

    await expect(userProjectionService.applyUserRegistered(event())).rejects.toThrow(
      "connection terminated",
    );
    expect(db.processed.size).toBe(0);
    expect(db.users.size).toBe(0);

    delete db.failures.projection;
    await expect(userProjectionService.applyUserRegistered(event())).resolves.toBe("CREATED");
    expect(db.users.has(userId)).toBe(true);
  });

  it("applies concurrently delivered duplicates exactly once", async () => {
    const results = await Promise.all([
      userProjectionService.applyUserRegistered(event()),
      userProjectionService.applyUserRegistered(event()),
      userProjectionService.applyUserRegistered(event()),
    ]);

    expect(results.sort()).toEqual(["CREATED", "DUPLICATE_EVENT", "DUPLICATE_EVENT"]);
    expect(db.platformUserRepository.createIfAbsent).toHaveBeenCalledOnce();
    expect(db.processed.size).toBe(1);
  });
});
