import { describe, it, expect, beforeEach, vi } from "vitest";

const query = vi.hoisted(() => vi.fn(async () => []));

vi.mock("../../db/sequelize", () => ({ sequelize: { query } }));
vi.mock("../../db/models", () => ({ Invitation: {}, Membership: {} }));

import {
  invitationRepository,
  recipientLockKey,
  sortedRecipientLockKeys,
} from "../invitation.repository";

const ORG = "11111111-1111-4111-8111-111111111111";
const transaction = { id: "tx" } as never;

beforeEach(() => query.mockClear());

describe("recipient advisory locks", () => {
  it("derives stable signed 64-bit keys scoped to the organization", () => {
    const key = recipientLockKey(ORG, "a@x.test");

    expect(key).toBe(recipientLockKey(ORG, "a@x.test"));
    expect(key).not.toBe(recipientLockKey("22222222-2222-4222-8222-222222222222", "a@x.test"));
    expect(key >= -(2n ** 63n) && key < 2n ** 63n).toBe(true);
  });

  it("orders keys identically regardless of request order", () => {
    const emails = ["c@x.test", "a@x.test", "b@x.test"];

    expect(sortedRecipientLockKeys(ORG, emails)).toEqual(
      sortedRecipientLockKeys(ORG, [...emails].reverse()),
    );
  });

  it("locks each distinct key once, ascending, inside the transaction", async () => {
    await invitationRepository.lockRecipients(
      ORG,
      ["b@x.test", "a@x.test", "b@x.test"],
      { transaction },
    );

    const keys = query.mock.calls.map((call) => (call as unknown[])[1] as { bind: string[] });
    expect(query).toHaveBeenCalledTimes(2);
    for (const call of query.mock.calls as unknown[][]) {
      expect(call[0]).toBe("SELECT pg_advisory_xact_lock($1::bigint)");
      expect(call[1]).toMatchObject({ transaction });
    }
    const bound = keys.map((options) => BigInt(options.bind[0]));
    expect(bound[0] < bound[1]).toBe(true);
  });

  it("refuses to run outside a transaction (locks would leak to the session)", async () => {
    await expect(invitationRepository.lockRecipients(ORG, ["a@x.test"], {})).rejects.toThrow(
      "requires a transaction",
    );
    expect(query).not.toHaveBeenCalled();
  });
});
