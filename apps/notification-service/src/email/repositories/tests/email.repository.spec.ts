import { describe, it, expect, beforeEach, vi } from "vitest";
import { UniqueConstraintError } from "sequelize";

/**
 * Fake Email model backed by an in-memory table that enforces the emails.eventId
 * unique constraint the way Sequelize's Postgres dialect reports it:
 * a UniqueConstraintError with `fields: { eventId }`.
 */
const table = vi.hoisted(() => {
  const rows: Array<Record<string, any>> = [];
  let idCounter = 0;

  return {
    rows,
    reset() {
      rows.length = 0;
      idCounter = 0;
    },
    nextId: () => `email-${++idCounter}`,
  };
});

vi.mock("../../../db/models/email.model", async () => {
  const { UniqueConstraintError } = await import("sequelize");

  return {
    Email: {
      findOne: vi.fn(async ({ where }: { where: { eventId: string } }) => {
        const row = table.rows.find((r) => r.eventId === where.eventId);
        return row ? { ...row } : null;
      }),
      create: vi.fn(async (data: Record<string, any>) => {
        if (table.rows.some((r) => r.eventId === data.eventId)) {
          throw new UniqueConstraintError({
            message: "Validation error",
            fields: { eventId: data.eventId },
          });
        }
        const row = { ...data, id: table.nextId() };
        table.rows.push(row);
        return { ...row };
      }),
    },
  };
});

import { emailRepository } from "../email.repository";
import { Email } from "../../../db/models/email.model";
import { EmailStatus, EmailType } from "../../../constants/emailConstants";

const newEmail = (eventId = "event-1") => ({
  eventId,
  type: EmailType.OTP,
  to: "user@example.com",
  template: "otp",
  payload: { year: "2026" },
  metadata: { source: "identity-service" },
  status: EmailStatus.PENDING,
});

const findOne = vi.mocked(Email.findOne);
const create = vi.mocked(Email.create);

describe("EmailRepository.createIfNotExists", () => {
  beforeEach(() => {
    table.reset();
    // mockReset (not clear) also drops unconsumed *Once overrides, restoring
    // the fake table implementations so a failing test can't leak into the next.
    findOne.mockReset();
    create.mockReset();
  });

  it("creates the email with the given fields unchanged", async () => {
    const created = await emailRepository.createIfNotExists(newEmail());

    expect(create).toHaveBeenCalledWith(newEmail(), { transaction: undefined });
    expect(created).toEqual({ ...newEmail(), id: "email-1" });
    expect(table.rows).toHaveLength(1);
  });

  it("returns the existing record when the event was already processed", async () => {
    const first = await emailRepository.createIfNotExists(newEmail());
    const second = await emailRepository.createIfNotExists(newEmail());

    expect(table.rows).toHaveLength(1);
    expect(second).toEqual(first);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("creates separate rows for different events", async () => {
    await emailRepository.createIfNotExists(newEmail("event-1"));
    await emailRepository.createIfNotExists(newEmail("event-2"));

    expect(table.rows.map((row) => row.eventId)).toEqual([
      "event-1",
      "event-2",
    ]);
  });

  it("resolves concurrent deliveries of the same event to one row", async () => {
    const [a, b] = await Promise.all([
      emailRepository.createIfNotExists(newEmail()),
      emailRepository.createIfNotExists(newEmail()),
    ]);

    expect(table.rows).toHaveLength(1);
    expect(a).toEqual(b);
    // Both passed the initial lookup and tried to insert; the loser hit the
    // constraint and looked the winner's row up again.
    expect(create).toHaveBeenCalledTimes(2);
    expect(findOne).toHaveBeenCalledTimes(3);
  });

  it("returns the existing record after a simulated eventId conflict", async () => {
    const winner = { ...newEmail(), id: "email-winner" };
    findOne.mockResolvedValueOnce(null).mockResolvedValueOnce(winner as never);
    create.mockRejectedValueOnce(
      new UniqueConstraintError({ fields: { eventId: "event-1" } }),
    );

    await expect(emailRepository.createIfNotExists(newEmail())).resolves.toBe(
      winner,
    );
  });

  it("propagates unrelated database errors without retrying the lookup", async () => {
    const dbError = new Error("connection terminated");
    create.mockRejectedValueOnce(dbError);

    await expect(emailRepository.createIfNotExists(newEmail())).rejects.toBe(
      dbError,
    );
    expect(findOne).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["another column", { id: "email-1" }],
    ["a composite key including eventId", { eventId: "event-1", to: "x" }],
    ["no reported columns", {}],
  ])(
    "propagates a unique violation on %s",
    async (_, fields: Record<string, unknown>) => {
      const conflict = new UniqueConstraintError({ fields });
      create.mockRejectedValueOnce(conflict);

      await expect(emailRepository.createIfNotExists(newEmail())).rejects.toBe(
        conflict,
      );
      expect(findOne).toHaveBeenCalledTimes(1);
    },
  );

  it("propagates the original conflict when the follow-up lookup finds no row", async () => {
    const conflict = new UniqueConstraintError({
      fields: { eventId: "event-1" },
    });
    create.mockRejectedValueOnce(conflict);

    await expect(emailRepository.createIfNotExists(newEmail())).rejects.toBe(
      conflict,
    );
    expect(findOne).toHaveBeenCalledTimes(2);
  });
});
