import { describe, it, expect, beforeEach, vi } from "vitest";
import { QueryTypes } from "sequelize";

const query = vi.hoisted(() => vi.fn());

vi.mock("../../db/sequelize", () => ({ sequelize: { query } }));
vi.mock("../../db/models", () => ({ ProcessedEvent: {} }));
vi.mock("../../db/models/platform-user.model", () => ({ PlatformUser: {} }));

import { processedEventRepository } from "../processedEvent.repository";
import { platformUserRepository } from "../platformUserRepository";

const transaction = { id: "tx" } as never;
const sqlOf = () => (query.mock.lastCall![0] as string).replace(/\s+/g, " ");
const optionsOf = () => query.mock.lastCall![1];

beforeEach(() => query.mockReset());

describe("processedEventRepository.recordIfAbsent", () => {
  it("relies on the eventId unique constraint and binds values", async () => {
    query.mockResolvedValueOnce([{ id: "row" }]);

    await expect(
      processedEventRepository.recordIfAbsent(
        { eventId: "e", eventType: "USER_REGISTERED", aggregateId: "u", source: "identity-service" },
        { transaction },
      ),
    ).resolves.toBe(true);

    expect(sqlOf()).toContain('ON CONFLICT ("eventId") DO NOTHING RETURNING id');
    expect(sqlOf()).not.toMatch(/payload/i);
    expect(optionsOf()).toEqual({
      bind: ["e", "USER_REGISTERED", "u", "identity-service"],
      type: QueryTypes.SELECT,
      transaction,
    });
  });

  it("reports a duplicate when no row is returned", async () => {
    query.mockResolvedValueOnce([]);

    await expect(
      processedEventRepository.recordIfAbsent(
        { eventId: "e", eventType: "t", aggregateId: null, source: "s" },
        { transaction },
      ),
    ).resolves.toBe(false);
  });
});

describe("platformUserRepository.createIfAbsent", () => {
  it("never updates an existing projection", async () => {
    query.mockResolvedValueOnce([]);

    await expect(
      platformUserRepository.createIfAbsent(
        { userId: "u", email: "a@b.c", firstName: null, lastName: "L", status: "ACTIVE" },
        { transaction },
      ),
    ).resolves.toBe(false);

    expect(sqlOf()).toContain('ON CONFLICT ("userId") DO NOTHING');
    expect(sqlOf()).not.toMatch(/DO UPDATE/i);
    expect(optionsOf()).toMatchObject({
      bind: ["u", "a@b.c", null, "L", "ACTIVE"],
      transaction,
    });
  });
});
