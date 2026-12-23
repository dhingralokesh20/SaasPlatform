"use strict";

const { DataTypes } = require("sequelize");

// Prepares outbox_events for retry scheduling and stale PROCESSING recovery.
// Additive only: both columns are nullable with no default, so existing rows
// are left untouched (NULL) and Postgres does not rewrite the table.
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      // When a FAILED event becomes eligible to publish again.
      await queryInterface.addColumn(
        "outbox_events",
        "nextRetryAt",
        {
          type: DataTypes.DATE,
          allowNull: true,
        },
        { transaction },
      );

      // When the event was claimed (PENDING -> PROCESSING).
      await queryInterface.addColumn(
        "outbox_events",
        "processingStartedAt",
        {
          type: DataTypes.DATE,
          allowNull: true,
        },
        { transaction },
      );

      // Supports selecting events by status that are due for retry.
      await queryInterface.addIndex("outbox_events", {
        fields: ["status", "nextRetryAt"],
        name: "idx_outbox_events_status_next_retry_at",
        transaction,
      });
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.removeIndex(
        "outbox_events",
        "idx_outbox_events_status_next_retry_at",
        { transaction },
      );

      await queryInterface.removeColumn(
        "outbox_events",
        "processingStartedAt",
        { transaction },
      );

      await queryInterface.removeColumn("outbox_events", "nextRetryAt", {
        transaction,
      });
    });
  },
};
