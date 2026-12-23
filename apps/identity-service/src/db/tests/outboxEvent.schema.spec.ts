import { describe, it, expect, vi } from "vitest";
import { DataTypes } from "sequelize";

// The real model, bound to an offline Postgres instance (never connects), so
// importing it doesn't need DB env vars.
vi.mock("../sequelize", async () => {
  const { Sequelize } = await import("sequelize");
  return { sequelize: new Sequelize({ dialect: "postgres", logging: false }) };
});

import { OutboxEvent } from "../models/outboxEvent.model";

const CREATE_MIGRATION = "004-create-outbox-events";
const RETRY_COLUMNS_MIGRATION = "005-add-outbox-retry-columns";

type Migration = {
  up: (queryInterface: unknown) => Promise<void>;
  down: (queryInterface: unknown) => Promise<void>;
};

const loadMigration = async (file: string): Promise<Migration> => {
  const module = await import(`../migrations/${file}.js`);
  return module.default ?? module;
};

type ColumnDefinition = {
  type: { key: string };
  allowNull?: boolean;
  primaryKey?: boolean;
};

// Records what a migration does instead of touching a database.
const runMigration = async (file: string, direction: "up" | "down") => {
  const transaction = { id: "migration-transaction" };
  const queryInterface = {
    createTable: vi.fn(),
    dropTable: vi.fn(),
    addColumn: vi.fn(),
    removeColumn: vi.fn(),
    addIndex: vi.fn(),
    removeIndex: vi.fn(),
    sequelize: {
      transaction: vi.fn(async (callback: (t: object) => unknown) =>
        callback(transaction),
      ),
      query: vi.fn(),
    },
  };

  await (await loadMigration(file))[direction](queryInterface);

  return { queryInterface, transaction };
};

const isNullable = (definition: ColumnDefinition) =>
  !(definition.allowNull === false || definition.primaryKey === true);

// Every column the migrations create, in migration order.
const migratedColumns = async () => {
  const create = await runMigration(CREATE_MIGRATION, "up");
  const retry = await runMigration(RETRY_COLUMNS_MIGRATION, "up");

  const [, createColumns] = create.queryInterface.createTable.mock.calls[0] as [
    string,
    Record<string, ColumnDefinition>,
  ];
  const added = Object.fromEntries(
    retry.queryInterface.addColumn.mock.calls.map(([, name, definition]) => [
      name as string,
      definition as ColumnDefinition,
    ]),
  );

  return { ...createColumns, ...added };
};

// Pre-existing drift (not part of this change): the model declares createdAt
// and updatedAt without allowNull: false, while the create migration makes them
// NOT NULL. Listed explicitly so any new nullability drift still fails.
const KNOWN_NULLABILITY_DRIFT = ["createdAt", "updatedAt"];

describe("outbox_events schema", () => {
  describe(RETRY_COLUMNS_MIGRATION, () => {
    it("adds nullable nextRetryAt and processingStartedAt timestamps", async () => {
      const { queryInterface, transaction } = await runMigration(
        RETRY_COLUMNS_MIGRATION,
        "up",
      );

      expect(queryInterface.addColumn.mock.calls).toEqual([
        [
          "outbox_events",
          "nextRetryAt",
          { type: DataTypes.DATE, allowNull: true },
          { transaction },
        ],
        [
          "outbox_events",
          "processingStartedAt",
          { type: DataTypes.DATE, allowNull: true },
          { transaction },
        ],
      ]);
    });

    it("adds the (status, nextRetryAt) index", async () => {
      const { queryInterface, transaction } = await runMigration(
        RETRY_COLUMNS_MIGRATION,
        "up",
      );

      expect(queryInterface.addIndex).toHaveBeenCalledExactlyOnceWith(
        "outbox_events",
        {
          fields: ["status", "nextRetryAt"],
          name: "idx_outbox_events_status_next_retry_at",
          transaction,
        },
      );
    });

    it("is additive only: no data rewrites, drops or type changes", async () => {
      const { queryInterface } = await runMigration(
        RETRY_COLUMNS_MIGRATION,
        "up",
      );

      expect(queryInterface.sequelize.query).not.toHaveBeenCalled();
      expect(queryInterface.removeColumn).not.toHaveBeenCalled();
      expect(queryInterface.dropTable).not.toHaveBeenCalled();
      expect(queryInterface.sequelize.transaction).toHaveBeenCalledTimes(1);
    });

    it("down removes exactly what up added, in reverse order", async () => {
      const { queryInterface, transaction } = await runMigration(
        RETRY_COLUMNS_MIGRATION,
        "down",
      );

      expect(queryInterface.removeIndex.mock.calls).toEqual([
        [
          "outbox_events",
          "idx_outbox_events_status_next_retry_at",
          { transaction },
        ],
      ]);
      expect(queryInterface.removeColumn.mock.calls).toEqual([
        ["outbox_events", "processingStartedAt", { transaction }],
        ["outbox_events", "nextRetryAt", { transaction }],
      ]);
      expect(
        queryInterface.removeIndex.mock.invocationCallOrder[0],
      ).toBeLessThan(queryInterface.removeColumn.mock.invocationCallOrder[0]);
      expect(queryInterface.dropTable).not.toHaveBeenCalled();
    });
  });

  describe("OutboxEvent model", () => {
    it("has exactly the columns the migrations create", async () => {
      const columns = await migratedColumns();

      expect(Object.keys(OutboxEvent.getAttributes()).sort()).toEqual(
        Object.keys(columns).sort(),
      );
    });

    it("matches each migrated column's type and nullability", async () => {
      const columns = await migratedColumns();
      const attributes = OutboxEvent.getAttributes() as Record<
        string,
        ColumnDefinition
      >;

      for (const [name, column] of Object.entries(columns)) {
        expect(attributes[name].type.key, name).toBe(column.type.key);

        if (!KNOWN_NULLABILITY_DRIFT.includes(name)) {
          expect(isNullable(attributes[name]), name).toBe(isNullable(column));
        }
      }
    });

    it("declares the new columns as nullable DATE attributes", () => {
      const attributes = OutboxEvent.getAttributes() as Record<
        string,
        ColumnDefinition
      >;

      for (const name of ["nextRetryAt", "processingStartedAt"]) {
        expect(attributes[name].type.key, name).toBe(DataTypes.DATE.key);
        expect(isNullable(attributes[name]), name).toBe(true);
      }
    });
  });
});
