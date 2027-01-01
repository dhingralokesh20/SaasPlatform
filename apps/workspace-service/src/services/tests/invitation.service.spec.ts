import { describe, it, expect, beforeEach, vi } from "vitest";

/**
 * In-memory stand-in for the workspace tables, emulating the PostgreSQL
 * behaviour the invitation service depends on:
 *  - writes inside a transaction are staged and applied only on commit;
 *  - reads with `lock` take a transaction-scoped row lock (FOR UPDATE /
 *    FOR SHARE): a second locker waits, then reads the latest committed row;
 *  - unique_pending_invitation_organization_email: an insert waits for an
 *    uncommitted insert of the same (organizationId, email) and then fails
 *    if that one committed;
 *  - unique_membership_user_organization.
 * Every repository call yields, so concurrent requests interleave.
 */
const db = vi.hoisted(() => {
  const { UniqueConstraintError } = require("sequelize");

  type Row = Record<string, any> & { id: string };
  type Tx = {
    id: number;
    LOCK: { UPDATE: "UPDATE"; SHARE: "SHARE" };
    staged: Array<() => void>;
    releases: Array<() => void>;
    // Rows this transaction already updated to EXPIRED (visible to itself).
    expired: Set<string>;
    // Locks held by this transaction; PostgreSQL locks are reentrant.
    held: Set<string>;
  };

  const tables = {
    organizations: new Map<string, Row>(),
    platformUsers: new Map<string, Row>(),
    memberships: new Map<string, Row>(),
    invitations: new Map<string, Row>(),
  };
  const outbox: Row[] = [];
  const rowLocks = new Map<string, Promise<void>>();
  const keyLocks = new Map<string, Promise<void>>();
  const advisoryLocks = new Map<string, Promise<void>>();
  const lockOrder: string[] = [];
  const failures: {
    outboxAfter?: number;
    invitationSave?: boolean;
    // Pauses an invitation save (i.e. a transaction just before commit).
    invitationSaveGate?: Promise<void>;
  } = {};
  // Set by the repository mock factory to the real key ordering.
  const sorting: { keys?: (organizationId: string, emails: string[]) => string[] } = {};
  let ids = 0;
  let txIds = 0;

  const tick = () => new Promise((resolve) => setTimeout(resolve, 1));
  const uuid = () =>
    `00000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`;

  const stage = (tx: Tx | undefined, apply: () => void) => {
    if (!tx) throw new Error("write outside transaction");
    tx.staged.push(apply);
  };

  const lockOn = async (map: Map<string, Promise<void>>, key: string, tx: Tx) => {
    const kind = map === advisoryLocks ? "advisory" : map === rowLocks ? "row" : "key";
    const heldKey = `${kind}:${key}`;
    if (tx.held.has(heldKey)) return;
    tx.held.add(heldKey);
    const previous = map.get(key) ?? Promise.resolve();
    let release!: () => void;
    const mine = new Promise<void>((resolve) => (release = resolve));
    map.set(key, previous.then(() => mine));
    tx.releases.push(release);
    await previous;
  };

  // Model-like copy: mutate, then save({ transaction }) stages the change.
  const instance = (row: Row) => {
    const copy: Row = {
      ...row,
      save: vi.fn(async ({ transaction }: { transaction: Tx }) => {
        await tick();
        if (failures.invitationSave && tables.invitations.has(row.id)) {
          throw new Error("invitation save failed");
        }
        if (failures.invitationSaveGate && tables.invitations.has(row.id)) {
          await failures.invitationSaveGate;
        }
        const { save: _save, ...changes } = copy;
        stage(transaction, () => Object.assign(row, changes, { updatedAt: new Date() }));
        return copy;
      }),
    };
    return copy;
  };

  const read = async (
    table: Map<string, Row>,
    predicate: (row: Row) => boolean,
    options?: { transaction?: Tx; lock?: string },
  ) => {
    await tick();
    let row = [...table.values()].find(predicate);
    if (row && options?.lock && options.transaction) {
      await lockOn(rowLocks, row.id, options.transaction);
      row = table.get(row.id);
      if (row && !predicate(row)) row = undefined;
    }
    return row ? instance(row) : null;
  };

  const isPendingAndLive = (row: Row) =>
    row.status === "PENDING" && row.expiresAt.getTime() > Date.now();

  return {
    tables,
    outbox,
    failures,
    sorting,
    lockOrder,
    uuid,
    reset() {
      Object.values(tables).forEach((table) => table.clear());
      outbox.length = 0;
      rowLocks.clear();
      keyLocks.clear();
      advisoryLocks.clear();
      lockOrder.length = 0;
      delete failures.invitationSaveGate;
      delete failures.outboxAfter;
      delete failures.invitationSave;
    },

    sequelize: {
      transaction: vi.fn(async (callback: (tx: Tx) => Promise<unknown>) => {
        const tx: Tx = {
          id: ++txIds,
          LOCK: { UPDATE: "UPDATE", SHARE: "SHARE" },
          staged: [],
          releases: [],
          expired: new Set(),
          held: new Set(),
        };
        try {
          const result = await callback(tx);
          tx.staged.forEach((apply) => apply());
          return result;
        } finally {
          tx.staged = [];
          tx.releases.forEach((release) => release());
        }
      }),
    },

    invitationRepository: {
      lockRecipients: vi.fn(
        async (organizationId: string, emails: string[], options: { transaction: Tx }) => {
          for (const key of sorting.keys!(organizationId, emails)) {
            await tick();
            lockOrder.push(key);
            await lockOn(advisoryLocks, key, options.transaction);
          }
        },
      ),
      createInvitation: vi.fn(async (data: Row, options: { transaction: Tx }) => {
        await tick();
        const tx = options.transaction;
        const key = `${data.organizationId}:${data.email}`;
        // Waits for a concurrent uncommitted insert of the same key.
        await lockOn(keyLocks, key, tx);
        const duplicate = [...tables.invitations.values()].some(
          (row) =>
            row.organizationId === data.organizationId &&
            row.email === data.email &&
            row.status === "PENDING" &&
            !tx.expired.has(row.id),
        );
        if (duplicate) {
          throw new UniqueConstraintError({
            fields: { organizationId: data.organizationId, email: data.email },
          });
        }
        const row: Row = {
          ...data,
          id: uuid(),
          status: "PENDING",
          acceptedAt: null,
          revokedAt: null,
          lastSentAt: new Date(),
          resendCount: 0,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        stage(tx, () => tables.invitations.set(row.id, row));
        return instance(row);
      }),
      findActivePendingByEmails: vi.fn(
        async (organizationId: string, emails: string[]) => {
          await tick();
          return [...tables.invitations.values()].filter(
            (row) =>
              row.organizationId === organizationId &&
              emails.includes(row.email) &&
              isPendingAndLive(row),
          );
        },
      ),
      expireLapsedPending: vi.fn(
        async (organizationId: string, emails: string[], options: { transaction: Tx }) => {
          await tick();
          const lapsed = [...tables.invitations.values()].filter(
            (row) =>
              row.organizationId === organizationId &&
              emails.includes(row.email) &&
              row.status === "PENDING" &&
              row.expiresAt.getTime() <= Date.now(),
          );
          lapsed.forEach((row) => options.transaction.expired.add(row.id));
          stage(options.transaction, () =>
            lapsed.forEach((row) => (row.status = "EXPIRED")),
          );
          return [lapsed.length];
        },
      ),
      markExpired: vi.fn(async (id: string, options?: { transaction?: Tx }) => {
        await tick();
        const apply = () => {
          const row = tables.invitations.get(id);
          if (row?.status === "PENDING" && row.expiresAt.getTime() <= Date.now()) {
            row.status = "EXPIRED";
          }
        };
        if (options?.transaction) stage(options.transaction, apply);
        else apply();
        return [1];
      }),
      findByTokenHash: vi.fn((tokenHash: string, options?: { transaction?: Tx; lock?: string }) =>
        read(tables.invitations, (row) => row.tokenHash === tokenHash, options),
      ),
      findByIdInOrganization: vi.fn(
        (id: string, organizationId: string, options?: { transaction?: Tx; lock?: string }) =>
          read(
            tables.invitations,
            (row) => row.id === id && row.organizationId === organizationId,
            options,
          ),
      ),
      listByOrganization: vi.fn(async (organizationId: string) => {
        await tick();
        const rows = [...tables.invitations.values()]
          .filter((row) => row.organizationId === organizationId)
          .map(instance);
        return { rows, count: rows.length };
      }),
    },

    membershipRepository: {
      findById: vi.fn((id: string, options?: { transaction?: Tx; lock?: string }) =>
        read(tables.memberships, (row) => row.id === id, options),
      ),
      findMembershipsByEmailsAndOrganization: vi.fn(
        async (emails: string[], organizationId: string) => {
          await tick();
          return [...tables.memberships.values()].filter(
            (row) => row.organizationId === organizationId && emails.includes(row.email),
          );
        },
      ),
      findMembershipByEmailAndOrganization: vi.fn(
        (email: string, organizationId: string, options?: { transaction?: Tx }) =>
          read(
            tables.memberships,
            (row) => row.email === email && row.organizationId === organizationId,
            options,
          ),
      ),
      findAnyMembershipByUserAndOrganization: vi.fn(
        (userId: string, organizationId: string, options?: { transaction?: Tx; lock?: string }) =>
          read(
            tables.memberships,
            (row) => row.userId === userId && row.organizationId === organizationId,
            options,
          ),
      ),
      createMembership: vi.fn(async (data: Row, options: { transaction: Tx }) => {
        await tick();
        const exists = [...tables.memberships.values()].some(
          (row) => row.userId === data.userId && row.organizationId === data.organizationId,
        );
        if (exists) {
          throw new UniqueConstraintError({ fields: { userId: data.userId } });
        }
        const row: Row = { ...data, id: uuid() };
        stage(options.transaction, () => tables.memberships.set(row.id, row));
        return instance(row);
      }),
    },

    organizationRepository: {
      findById: vi.fn((id: string, options?: { transaction?: Tx; lock?: string }) =>
        read(tables.organizations, (row) => row.id === id, options),
      ),
    },

    platformUserRepository: {
      findPlatformUserById: vi.fn((userId: string, options?: { transaction?: Tx }) =>
        read(tables.platformUsers, (row) => row.userId === userId, options),
      ),
    },

    outboxEventService: {
      createEvent: vi.fn(async (event: Row, options: { transaction: Tx }) => {
        await tick();
        if (failures.outboxAfter !== undefined && failures.outboxAfter-- <= 0) {
          throw new Error("outbox insert failed");
        }
        stage(options.transaction, () => outbox.push(event));
        return event;
      }),
    },

    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
  };
});

vi.mock("../../db/sequelize", () => ({ sequelize: db.sequelize }));
vi.mock("../../db/models", () => ({ Invitation: class {} }));
vi.mock("../../repositories/invitation.repository", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../repositories/invitation.repository")>();
  // The fake acquires advisory locks in the real repository's global order.
  db.sorting.keys = actual.sortedRecipientLockKeys;
  return { ...actual, invitationRepository: db.invitationRepository };
});
vi.mock("../../repositories/membership.repository", () => ({
  membershipRepository: db.membershipRepository,
}));
vi.mock("../../repositories/organization.repository", () => ({
  OrganizationRepository: vi.fn(function () {
    return db.organizationRepository;
  }),
}));
vi.mock("../../repositories/platformUserRepository", () => ({
  platformUserRepository: db.platformUserRepository,
}));
vi.mock("../outboxEvent.service", () => ({
  outboxEventService: db.outboxEventService,
}));
vi.mock("../../config/env.config", () => ({
  envConfig: { FRONTEND_URL: "http://localhost:4200" },
}));
vi.mock("../../logger", () => ({ logger: db.logger }));

import { InvitationService } from "../invitation.service";
import { hashInvitationToken } from "../../utils/crypto";

const service = new InvitationService();

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "22222222-2222-4222-8222-222222222222";
const ADMIN = { userId: "aaaaaaaa-0000-4000-8000-000000000001", email: "admin@acme.test" };
const BOB = { userId: "bbbbbbbb-0000-4000-8000-000000000002", email: "bob@acme.test" };
const MALLORY = { userId: "cccccccc-0000-4000-8000-000000000003", email: "mallory@evil.test" };

let adminMembershipId: string;

const addMembership = (userId: string, email: string, status = "ACTIVE", organizationId = ORG) => {
  const id = db.uuid();
  db.tables.memberships.set(id, { id, userId, email, organizationId, status });
  return id;
};

const addPlatformUser = (userId: string, email: string, status = "ACTIVE") => {
  db.tables.platformUsers.set(userId, { id: userId, userId, email, status });
};

const invite = (emails: string[], organizationId = ORG) =>
  service.createInvitations({
    organizationId,
    emails,
    invitedBy: adminMembershipId,
    invitedByUserId: ADMIN.userId,
    invitedByEmail: ADMIN.email,
  });

const adminActor = () => ({ membershipId: adminMembershipId, userId: ADMIN.userId });

// Raw tokens only exist in the invitation URL of the outbox event.
const tokenFromEvent = (index = db.outbox.length - 1) =>
  new URL(db.outbox[index].payload.invitationUrl).searchParams.get("token")!;

const inviteBob = async () => {
  const result = await invite([BOB.email]);
  return { invitationId: result.results[0].invitationId, token: tokenFromEvent() };
};

const accept = (token: string, user = BOB) =>
  service.acceptInvitation({ token, userId: user.userId, userEmail: user.email });

const invitationRow = (id: string) => db.tables.invitations.get(id)!;
const membershipsOf = (userId: string) =>
  [...db.tables.memberships.values()].filter((row) => row.userId === userId);

beforeEach(() => {
  db.reset();
  vi.clearAllMocks();
  db.tables.organizations.set(ORG, { id: ORG, name: "Acme", status: "ACTIVE" });
  db.tables.organizations.set(OTHER_ORG, { id: OTHER_ORG, name: "Other", status: "ACTIVE" });
  addPlatformUser(ADMIN.userId, ADMIN.email);
  addPlatformUser(BOB.userId, BOB.email);
  addPlatformUser(MALLORY.userId, MALLORY.email);
  adminMembershipId = addMembership(ADMIN.userId, ADMIN.email);
});

describe("createInvitations", () => {
  it("normalizes, dedupes and atomically stores hashed tokens with outbox events", async () => {
    const result = await invite([" Bob@Acme.test ", "bob@acme.test", "carol@acme.test"]);

    expect(result).toMatchObject({ total: 2, invited: 2, skipped: 0 });
    expect(result.results.map((r) => r.email)).toEqual(["bob@acme.test", "carol@acme.test"]);
    expect(db.tables.invitations.size).toBe(2);
    expect(db.outbox).toHaveLength(2);

    for (const [index, event] of db.outbox.entries()) {
      const row = invitationRow(event.aggregateId);
      const token = tokenFromEvent(index);
      expect(token).toMatch(/^[0-9a-f]{64}$/);
      expect(row.tokenHash).toBe(hashInvitationToken(token));
      expect(row.tokenHash).not.toBe(token);
      expect(event).toMatchObject({ eventType: "INVITATION_CREATED", aggregateType: "INVITATION" });
    }
  });

  it("rejects the whole batch and reports every failing recipient", async () => {
    addMembership(BOB.userId, BOB.email);
    addMembership("dddddddd-0000-4000-8000-000000000004", "sus@acme.test", "SUSPENDED");
    await invite(["pending@acme.test"]);
    db.outbox.length = 0;

    await expect(
      invite(["ok@acme.test", "not-an-email", ADMIN.email, BOB.email, "sus@acme.test", "pending@acme.test"]),
    ).rejects.toMatchObject({
      code: "INVITATION_VALIDATION_FAILED",
      statusCode: 400,
      data: {
        errors: [
          { email: "not-an-email", code: "INVALID_EMAIL" },
          { email: ADMIN.email, code: "SELF_INVITATION" },
          { email: BOB.email, code: "ALREADY_MEMBER" },
          { email: "sus@acme.test", code: "MEMBERSHIP_SUSPENDED" },
          { email: "pending@acme.test", code: "ALREADY_INVITED" },
        ],
      },
    });
    expect([...db.tables.invitations.values()].map((r) => r.email)).toEqual(["pending@acme.test"]);
    expect(db.outbox).toHaveLength(0);
  });

  it("allows inviting a REMOVED member again", async () => {
    addMembership(BOB.userId, BOB.email, "REMOVED");
    await expect(invite([BOB.email])).resolves.toMatchObject({ invited: 1 });
  });

  it("rolls back every invitation when one outbox write fails", async () => {
    db.failures.outboxAfter = 1;

    await expect(invite(["a@acme.test", "b@acme.test"])).rejects.toThrow("outbox insert failed");
    expect(db.tables.invitations.size).toBe(0);
    expect(db.outbox).toHaveLength(0);
  });

  it("lets an expired pending invitation be replaced and marks it EXPIRED", async () => {
    const { invitationId } = await inviteBob();
    invitationRow(invitationId).expiresAt = new Date(Date.now() - 1000);

    const result = await invite([BOB.email]);

    expect(invitationRow(invitationId).status).toBe("EXPIRED");
    const replacement = invitationRow(result.results[0].invitationId);
    expect(replacement.status).toBe("PENDING");
  });

  it("creates exactly one invitation for concurrent duplicate requests", async () => {
    const results = await Promise.allSettled([invite([BOB.email]), invite([BOB.email])]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({
      code: "INVITATION_VALIDATION_FAILED",
      data: { errors: [{ email: BOB.email, code: "ALREADY_INVITED" }] },
    });
    expect(db.tables.invitations.size).toBe(1);
    expect(db.outbox).toHaveLength(1);
  });
});

describe("getInvitationContext", () => {
  it("returns organization details and the signed-in email", async () => {
    const { invitationId, token } = await inviteBob();

    const context = await service.getInvitationContext({ token, user: { email: BOB.email } });

    expect(context).toMatchObject({
      invitationId,
      email: BOB.email,
      organization: { id: ORG, name: "Acme" },
      authenticated: true,
      emailMatches: true,
      currentUserEmail: BOB.email,
    });
  });

  it("does not expose a current email for anonymous visitors", async () => {
    const { token } = await inviteBob();

    const context = await service.getInvitationContext({ token });

    expect(context).toMatchObject({ authenticated: false, emailMatches: false });
    expect(context).not.toHaveProperty("currentUserEmail");
  });

  it("flags a different signed-in account", async () => {
    const { token } = await inviteBob();

    await expect(
      service.getInvitationContext({ token, user: { email: MALLORY.email } }),
    ).resolves.toMatchObject({ emailMatches: false, currentUserEmail: MALLORY.email });
  });

  it.each([
    ["unknown token", "INVITATION_NOT_FOUND", 404],
    ["expired", "INVITATION_EXPIRED", 410],
    ["revoked", "INVITATION_REVOKED", 410],
    ["accepted", "INVITATION_ALREADY_ACCEPTED", 409],
    ["disabled organization", "ORGANIZATION_INACTIVE", 403],
  ])("rejects a %s invitation", async (scenario, code, statusCode) => {
    const { invitationId, token } = await inviteBob();
    const row = invitationRow(invitationId);
    if (scenario === "expired") row.expiresAt = new Date(Date.now() - 1);
    if (scenario === "revoked") row.status = "REVOKED";
    if (scenario === "accepted") row.status = "ACCEPTED";
    if (scenario === "disabled organization") db.tables.organizations.get(ORG)!.status = "DISABLED";

    await expect(
      service.getInvitationContext({ token: scenario === "unknown token" ? "f".repeat(64) : token }),
    ).rejects.toMatchObject({ code, statusCode });
    if (scenario === "expired") expect(row.status).toBe("EXPIRED");
  });
});

describe("acceptInvitation", () => {
  it("creates the membership and consumes the invitation atomically", async () => {
    const { invitationId, token } = await inviteBob();

    const result = await accept(token);

    expect(result).toMatchObject({ organizationId: ORG, alreadyAccepted: false });
    expect(membershipsOf(BOB.userId)).toEqual([
      expect.objectContaining({ id: result.membershipId, status: "ACTIVE", email: BOB.email }),
    ]);
    expect(invitationRow(invitationId)).toMatchObject({ status: "ACCEPTED", acceptedAt: expect.any(Date) });
  });

  it("matches the invited email case-insensitively", async () => {
    const { token } = await inviteBob();
    await expect(accept(token, { ...BOB, email: "BOB@Acme.Test" })).resolves.toBeDefined();
  });

  it("serializes concurrent duplicate acceptance into one membership", async () => {
    const { token } = await inviteBob();

    const [first, second] = await Promise.all([accept(token), accept(token)]);

    expect(membershipsOf(BOB.userId)).toHaveLength(1);
    expect([first.alreadyAccepted, second.alreadyAccepted].sort()).toEqual([false, true]);
    expect(first.membershipId).toBe(second.membershipId);
  });

  it("rolls back the membership when consuming the invitation fails", async () => {
    const { invitationId, token } = await inviteBob();
    db.failures.invitationSave = true;

    await expect(accept(token)).rejects.toThrow("invitation save failed");
    expect(membershipsOf(BOB.userId)).toHaveLength(0);
    expect(invitationRow(invitationId).status).toBe("PENDING");
  });

  it("maps a concurrent membership insert conflict to ALREADY_MEMBER without consuming", async () => {
    const { invitationId, token } = await inviteBob();
    // The membership exists in the table, but both reads ran before it was
    // committed by another request; only the unique constraint catches it.
    addMembership(BOB.userId, "bob-old@acme.test", "ACTIVE");
    db.membershipRepository.findAnyMembershipByUserAndOrganization.mockResolvedValueOnce(null);
    db.membershipRepository.findMembershipByEmailAndOrganization.mockResolvedValueOnce(null);

    await expect(accept(token)).rejects.toMatchObject({ code: "ALREADY_MEMBER", statusCode: 409 });
    expect(invitationRow(invitationId).status).toBe("PENDING");
  });

  describe("rejections leave the invitation pending and create no membership", () => {
    const expectUnconsumed = (invitationId: string, userId = BOB.userId) => {
      expect(invitationRow(invitationId).status).toBe("PENDING");
      expect(membershipsOf(userId).filter((m) => m.status === "ACTIVE")).toHaveLength(0);
    };

    it("rejects an unknown token", async () => {
      await expect(accept("0".repeat(64))).rejects.toMatchObject({ code: "INVITATION_NOT_FOUND", statusCode: 404 });
    });

    it("rejects a revoked invitation", async () => {
      const { invitationId, token } = await inviteBob();
      await service.revokeInvitation({ organizationId: ORG, invitationId, actor: adminActor() });

      await expect(accept(token)).rejects.toMatchObject({ code: "INVITATION_REVOKED", statusCode: 410 });
      expect(membershipsOf(BOB.userId)).toHaveLength(0);
    });

    it("rejects and marks an expired invitation", async () => {
      const { invitationId, token } = await inviteBob();
      invitationRow(invitationId).expiresAt = new Date(Date.now() - 1);

      await expect(accept(token)).rejects.toMatchObject({ code: "INVITATION_EXPIRED", statusCode: 410 });
      expect(invitationRow(invitationId).status).toBe("EXPIRED");
      expect(membershipsOf(BOB.userId)).toHaveLength(0);
    });

    it("rejects a recipient email mismatch", async () => {
      const { invitationId, token } = await inviteBob();

      await expect(accept(token, MALLORY)).rejects.toMatchObject({
        code: "INVITATION_EMAIL_MISMATCH",
        statusCode: 403,
      });
      expectUnconsumed(invitationId, MALLORY.userId);
    });

    it("rejects a disabled organization", async () => {
      const { invitationId, token } = await inviteBob();
      db.tables.organizations.get(ORG)!.status = "DISABLED";

      await expect(accept(token)).rejects.toMatchObject({ code: "ORGANIZATION_INACTIVE", statusCode: 403 });
      expectUnconsumed(invitationId);
    });

    it("returns USER_PROJECTION_UNAVAILABLE and logs only identifiers", async () => {
      const { invitationId, token } = await inviteBob();
      db.tables.platformUsers.delete(BOB.userId);

      await expect(accept(token)).rejects.toMatchObject({
        statusCode: 409,
        code: "USER_PROJECTION_UNAVAILABLE",
        message:
          "Please try again in a few moments. If the issue persists, please contact your administrator.",
      });
      expectUnconsumed(invitationId);

      expect(db.logger.warn).toHaveBeenCalledWith(
        "Invitation acceptance blocked: user projection missing",
        { userId: BOB.userId, invitationId, organizationId: ORG },
      );
      const logged = JSON.stringify(db.logger.warn.mock.calls);
      expect(logged).not.toContain(BOB.email);
      expect(logged).not.toContain(token);
    });

    it.each(["INACTIVE", "SUSPENDED"])("rejects a %s platform user with 403", async (status) => {
      const { invitationId, token } = await inviteBob();
      db.tables.platformUsers.get(BOB.userId)!.status = status;

      await expect(accept(token)).rejects.toMatchObject({ code: "PLATFORM_USER_INACTIVE", statusCode: 403 });
      expectUnconsumed(invitationId);
    });

    it("does not reactivate a suspended membership", async () => {
      const { invitationId, token } = await inviteBob();
      const membershipId = addMembership(BOB.userId, BOB.email, "SUSPENDED");

      await expect(accept(token)).rejects.toMatchObject({ code: "MEMBERSHIP_SUSPENDED", statusCode: 403 });
      expect(db.tables.memberships.get(membershipId)!.status).toBe("SUSPENDED");
      expect(invitationRow(invitationId).status).toBe("PENDING");
    });

    it("rejects an already active member", async () => {
      const { invitationId, token } = await inviteBob();
      addMembership(BOB.userId, BOB.email, "ACTIVE");

      await expect(accept(token)).rejects.toMatchObject({ code: "ALREADY_MEMBER", statusCode: 409 });
      expect(invitationRow(invitationId).status).toBe("PENDING");
    });

    it("rejects someone else accepting an already accepted invitation", async () => {
      const { token } = await inviteBob();
      await accept(token);

      await expect(accept(token, MALLORY)).rejects.toMatchObject({
        code: "INVITATION_ALREADY_ACCEPTED",
      });
    });
  });

  it("reactivates a REMOVED membership instead of duplicating it", async () => {
    const membershipId = addMembership(BOB.userId, BOB.email, "REMOVED");
    const { token } = await inviteBob();

    const result = await accept(token);

    expect(result.membershipId).toBe(membershipId);
    expect(membershipsOf(BOB.userId)).toEqual([expect.objectContaining({ status: "ACTIVE" })]);
  });
});

describe("revokeInvitation", () => {
  it("revokes a pending invitation and is idempotent", async () => {
    const { invitationId } = await inviteBob();

    const revoked = await service.revokeInvitation({ organizationId: ORG, invitationId, actor: adminActor() });
    expect(revoked).toMatchObject({ status: "REVOKED", revokedAt: expect.any(Date) });
    await expect(service.revokeInvitation({ organizationId: ORG, invitationId, actor: adminActor() })).resolves.toMatchObject({
      status: "REVOKED",
    });
  });

  it("cannot revoke an accepted invitation", async () => {
    const { invitationId, token } = await inviteBob();
    await accept(token);

    await expect(service.revokeInvitation({ organizationId: ORG, invitationId, actor: adminActor() })).rejects.toMatchObject({
      code: "INVITATION_NOT_PENDING",
    });
  });

  it("cannot address another organization's invitation", async () => {
    const { invitationId } = await inviteBob();

    await expect(
      service.revokeInvitation({ organizationId: OTHER_ORG, invitationId, actor: adminActor() }),
    ).rejects.toMatchObject({ code: "INVITATION_NOT_FOUND", statusCode: 404 });
    expect(invitationRow(invitationId).status).toBe("PENDING");
  });

  it("serializes with acceptance: revoke after accept fails, accept after revoke fails", async () => {
    const { invitationId, token } = await inviteBob();

    const [accepted, revoked] = await Promise.allSettled([
      accept(token),
      service.revokeInvitation({ organizationId: ORG, invitationId, actor: adminActor() }),
    ]);

    const finalStatus = invitationRow(invitationId).status;
    if (finalStatus === "ACCEPTED") {
      expect(accepted.status).toBe("fulfilled");
      expect(revoked.status).toBe("rejected");
    } else {
      expect(finalStatus).toBe("REVOKED");
      expect(accepted.status).toBe("rejected");
      expect(membershipsOf(BOB.userId)).toHaveLength(0);
    }
  });
});

describe("resendInvitation", () => {
  const ageLastSend = (invitationId: string, seconds = 120) => {
    invitationRow(invitationId).lastSentAt = new Date(Date.now() - seconds * 1000);
  };

  it("replaces the token atomically with a new outbox event; the old link stops working", async () => {
    const { invitationId, token: oldToken } = await inviteBob();
    ageLastSend(invitationId);

    const resent = await service.resendInvitation({ organizationId: ORG, invitationId, actor: adminActor() });
    const newToken = tokenFromEvent();

    expect(resent).toMatchObject({ status: "PENDING", resendCount: 1 });
    expect(db.outbox).toHaveLength(2);
    expect(db.outbox[1].eventType).toBe("INVITATION_CREATED");
    expect(newToken).not.toBe(oldToken);
    expect(invitationRow(invitationId).tokenHash).toBe(hashInvitationToken(newToken));

    await expect(accept(oldToken)).rejects.toMatchObject({ code: "INVITATION_NOT_FOUND" });
    await expect(service.getInvitationContext({ token: oldToken })).rejects.toMatchObject({
      code: "INVITATION_NOT_FOUND",
    });
    await expect(accept(newToken)).resolves.toMatchObject({ organizationId: ORG });
  });

  it("keeps the old token when the outbox write fails", async () => {
    const { invitationId, token } = await inviteBob();
    ageLastSend(invitationId);
    db.failures.outboxAfter = 0;

    await expect(service.resendInvitation({ organizationId: ORG, invitationId, actor: adminActor() })).rejects.toThrow();
    expect(invitationRow(invitationId).tokenHash).toBe(hashInvitationToken(token));
    expect(invitationRow(invitationId).resendCount).toBe(0);
  });

  it("enforces a cooldown between sends", async () => {
    const { invitationId } = await inviteBob();

    await expect(service.resendInvitation({ organizationId: ORG, invitationId, actor: adminActor() })).rejects.toMatchObject({
      code: "INVITATION_RESEND_COOLDOWN",
      statusCode: 429,
      data: { retryAfterSeconds: expect.any(Number) },
    });
  });

  it("sends once for concurrent resend requests", async () => {
    const { invitationId } = await inviteBob();
    ageLastSend(invitationId);

    const results = await Promise.allSettled([
      service.resendInvitation({ organizationId: ORG, invitationId, actor: adminActor() }),
      service.resendInvitation({ organizationId: ORG, invitationId, actor: adminActor() }),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(db.outbox).toHaveLength(2);
    expect(invitationRow(invitationId).resendCount).toBe(1);
  });

  it("caps the number of resends", async () => {
    const { invitationId } = await inviteBob();
    invitationRow(invitationId).resendCount = 5;
    ageLastSend(invitationId);

    await expect(service.resendInvitation({ organizationId: ORG, invitationId, actor: adminActor() })).rejects.toMatchObject({
      code: "INVITATION_RESEND_LIMIT_REACHED",
    });
  });

  it.each([
    ["revoked", "INVITATION_NOT_PENDING"],
    ["expired", "INVITATION_EXPIRED"],
  ])("rejects a %s invitation", async (scenario, code) => {
    const { invitationId } = await inviteBob();
    ageLastSend(invitationId);
    if (scenario === "revoked") invitationRow(invitationId).status = "REVOKED";
    if (scenario === "expired") invitationRow(invitationId).expiresAt = new Date(Date.now() - 1);

    await expect(service.resendInvitation({ organizationId: ORG, invitationId, actor: adminActor() })).rejects.toMatchObject({
      code,
    });
    expect(db.outbox).toHaveLength(1);
  });

  it("cannot resend another organization's invitation", async () => {
    const { invitationId } = await inviteBob();
    ageLastSend(invitationId);

    await expect(
      service.resendInvitation({ organizationId: OTHER_ORG, invitationId, actor: adminActor() }),
    ).rejects.toMatchObject({ code: "INVITATION_NOT_FOUND" });
  });
});

describe("listInvitations", () => {
  it("reports lapsed pending invitations as EXPIRED and never returns token hashes", async () => {
    const { invitationId } = await inviteBob();
    invitationRow(invitationId).expiresAt = new Date(Date.now() - 1);

    const result = await service.listInvitations({ organizationId: ORG, limit: 50, offset: 0 });

    expect(result.items).toEqual([
      expect.objectContaining({ id: invitationId, status: "EXPIRED", email: BOB.email }),
    ]);
    expect(result.items[0]).not.toHaveProperty("tokenHash");
    expect(db.invitationRepository.listByOrganization).toHaveBeenCalledWith(ORG, {
      status: undefined,
      limit: 50,
      offset: 0,
    });
  });
});

describe("review regressions", () => {
  const deferred = () => {
    let resolve!: () => void;
    const promise = new Promise<void>((r) => (resolve = r));
    return { promise, resolve };
  };

  // Fails the test instead of hanging when transactions deadlock.
  const withinDeadline = <T,>(work: Promise<T>, ms = 2000) =>
    Promise.race([
      work,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("deadlock: transactions never finished")), ms),
      ),
    ]);

  const settled = async (promise: Promise<unknown>) => {
    let done = false;
    promise.then(
      () => (done = true),
      () => (done = true),
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    return done;
  };

  const ageLastSend = (invitationId: string, seconds = 120) => {
    invitationRow(invitationId).lastSentAt = new Date(Date.now() - seconds * 1000);
  };

  describe("1. creation vs acceptance race", () => {
    it("revalidates inside the transaction after the accepting transaction commits", async () => {
      const { invitationId, token } = await inviteBob();
      const gate = deferred();
      db.failures.invitationSaveGate = gate.promise;

      // Accept holds Bob's recipient lock and is paused just before commit.
      const accepting = accept(token);
      await new Promise((resolve) => setTimeout(resolve, 50));
      const creating = invite([BOB.email]);

      // Creation must wait for the lock instead of validating against a
      // half-finished acceptance.
      expect(await settled(creating)).toBe(false);

      delete db.failures.invitationSaveGate;
      gate.resolve();

      await expect(accepting).resolves.toMatchObject({ alreadyAccepted: false });
      await expect(creating).rejects.toMatchObject({
        code: "INVITATION_VALIDATION_FAILED",
        data: { errors: [{ email: BOB.email, code: "ALREADY_MEMBER" }] },
      });
      // An active member never ends up with a fresh pending invitation.
      expect([...db.tables.invitations.values()].map((row) => row.status)).toEqual(["ACCEPTED"]);
      expect(invitationRow(invitationId).status).toBe("ACCEPTED");
    });

    it("takes the recipient lock before the invitation row lock in accept and resend", async () => {
      const { invitationId } = await inviteBob();
      ageLastSend(invitationId);

      const lockedReadIndex = (calls: unknown[][]) =>
        calls.findIndex((call) => (call.at(-1) as { lock?: string } | undefined)?.lock);

      vi.clearAllMocks();
      await service.resendInvitation({ organizationId: ORG, invitationId, actor: adminActor() });
      const byId = db.invitationRepository.findByIdInOrganization.mock;
      expect(db.invitationRepository.lockRecipients.mock.invocationCallOrder[0]).toBeLessThan(
        byId.invocationCallOrder[lockedReadIndex(byId.calls)],
      );

      vi.clearAllMocks();
      await accept(tokenFromEvent());
      const byToken = db.invitationRepository.findByTokenHash.mock;
      expect(db.invitationRepository.lockRecipients.mock.invocationCallOrder[0]).toBeLessThan(
        byToken.invocationCallOrder[lockedReadIndex(byToken.calls)],
      );
    });
  });

  describe("2. overlapping bulk requests", () => {
    it("completes [a, b] and [b, a] concurrently without deadlocking", async () => {
      const results = await withinDeadline(
        Promise.allSettled([
          invite(["a@acme.test", "b@acme.test"]),
          invite(["b@acme.test", "a@acme.test"]),
        ]),
      );

      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
      expect(rejected.reason.code).toBe("INVITATION_VALIDATION_FAILED");
      expect(db.tables.invitations.size).toBe(2);
    });

    it("acquires each request's recipient locks once, in one global order", async () => {
      await invite(["c@acme.test", "a@acme.test", "b@acme.test", "A@acme.test"]);

      expect(db.invitationRepository.lockRecipients).toHaveBeenCalledOnce();
      const sorted = [...db.lockOrder].sort((x, y) => (BigInt(x) < BigInt(y) ? -1 : 1));
      expect(db.lockOrder).toEqual(sorted);
      expect(db.lockOrder).toHaveLength(3);
    });
  });

  describe("4. sender authorization inside the transaction", () => {
    const run = (name: "create" | "revoke" | "resend", invitationId: string) => {
      if (name === "create") return invite(["new@acme.test"]);
      const args = { organizationId: ORG, invitationId, actor: adminActor() };
      return name === "revoke" ? service.revokeInvitation(args) : service.resendInvitation(args);
    };

    it.each(["create", "revoke", "resend"] as const)(
      "rejects %s when the sender's membership was suspended after the middleware ran",
      async (name) => {
        const { invitationId } = await inviteBob();
        ageLastSend(invitationId);
        db.outbox.length = 0;
        db.tables.memberships.get(adminMembershipId)!.status = "SUSPENDED";

        await expect(run(name, invitationId)).rejects.toMatchObject({
          code: "ORGANIZATION_MEMBERSHIP_NOT_FOUND",
          statusCode: 403,
        });
        expect(invitationRow(invitationId).status).toBe("PENDING");
        expect(db.outbox).toHaveLength(0);
        expect(db.tables.invitations.size).toBe(1);
      },
    );

    it.each([
      ["disabled organization", "ORGANIZATION_INACTIVE"],
      ["suspended sender account", "PLATFORM_USER_INACTIVE"],
      ["membership of another organization", "ORGANIZATION_MEMBERSHIP_NOT_FOUND"],
    ])("rejects creation for a %s", async (scenario, code) => {
      if (scenario === "disabled organization") db.tables.organizations.get(ORG)!.status = "DISABLED";
      if (scenario === "suspended sender account") {
        db.tables.platformUsers.get(ADMIN.userId)!.status = "SUSPENDED";
      }
      if (scenario === "membership of another organization") {
        adminMembershipId = addMembership(ADMIN.userId, ADMIN.email, "ACTIVE", OTHER_ORG);
      }

      await expect(invite(["new@acme.test"])).rejects.toMatchObject({ code });
      expect(db.tables.invitations.size).toBe(0);
      expect(db.outbox).toHaveLength(0);
    });
  });

  it("5. refuses to resend to a suspended member", async () => {
    const { invitationId, token } = await inviteBob();
    ageLastSend(invitationId);
    addMembership(BOB.userId, BOB.email, "SUSPENDED");

    await expect(
      service.resendInvitation({ organizationId: ORG, invitationId, actor: adminActor() }),
    ).rejects.toMatchObject({ code: "MEMBERSHIP_SUSPENDED", statusCode: 403 });
    expect(db.outbox).toHaveLength(1);
    expect(invitationRow(invitationId).tokenHash).toBe(hashInvitationToken(token));
  });

  describe("6. idempotent acceptance revalidates organization and user", () => {
    it.each([
      ["the organization was disabled", "ORGANIZATION_INACTIVE", 403],
      ["the user was suspended", "PLATFORM_USER_INACTIVE", 403],
      ["the projection disappeared", "USER_PROJECTION_UNAVAILABLE", 409],
    ])("does not report success when %s", async (scenario, code, statusCode) => {
      const { token } = await inviteBob();
      await accept(token);

      if (scenario === "the organization was disabled") db.tables.organizations.get(ORG)!.status = "DISABLED";
      if (scenario === "the user was suspended") db.tables.platformUsers.get(BOB.userId)!.status = "SUSPENDED";
      if (scenario === "the projection disappeared") db.tables.platformUsers.delete(BOB.userId);

      await expect(accept(token)).rejects.toMatchObject({ code, statusCode });
    });

    it("still reports success for an active repeat", async () => {
      const { token } = await inviteBob();
      await accept(token);
      await expect(accept(token)).resolves.toMatchObject({ alreadyAccepted: true });
    });
  });

  describe("7. expired invitations are never revoked", () => {
    it("records a lapsed pending invitation as EXPIRED and returns 410", async () => {
      const { invitationId } = await inviteBob();
      invitationRow(invitationId).expiresAt = new Date(Date.now() - 1);

      await expect(
        service.revokeInvitation({ organizationId: ORG, invitationId, actor: adminActor() }),
      ).rejects.toMatchObject({ code: "INVITATION_EXPIRED", statusCode: 410 });
      expect(invitationRow(invitationId).status).toBe("EXPIRED");
      expect(invitationRow(invitationId).revokedAt).toBeNull();
    });

    it("rejects revoking an invitation already marked EXPIRED", async () => {
      const { invitationId } = await inviteBob();
      invitationRow(invitationId).status = "EXPIRED";

      await expect(
        service.revokeInvitation({ organizationId: ORG, invitationId, actor: adminActor() }),
      ).rejects.toMatchObject({ code: "INVITATION_EXPIRED" });
      expect(invitationRow(invitationId).status).toBe("EXPIRED");
    });
  });
});
