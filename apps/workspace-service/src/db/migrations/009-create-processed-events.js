"use strict";

const { DataTypes } = require("sequelize");

// Transactional inbox for Kafka consumers. One row per processed eventId,
// written in the same transaction as the event's side effects; the unique
// eventId makes redelivered and concurrently processed events no-ops.
// Event payloads are deliberately not stored here.
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.createTable(
        "processed_events",
        {
          id: {
            type: DataTypes.UUID,
            allowNull: false,
            primaryKey: true,
            defaultValue: DataTypes.UUIDV4,
          },

          eventId: {
            type: DataTypes.STRING,
            allowNull: false,
          },

          eventType: {
            type: DataTypes.STRING,
            allowNull: false,
          },

          aggregateId: {
            type: DataTypes.STRING,
            allowNull: true,
          },

          source: {
            type: DataTypes.STRING,
            allowNull: false,
          },

          processedAt: {
            type: DataTypes.DATE,
            allowNull: false,
            defaultValue: DataTypes.NOW,
          },
        },
        { transaction },
      );

      await queryInterface.addConstraint("processed_events", {
        fields: ["eventId"],
        type: "unique",
        name: "unique_processed_events_event_id",
        transaction,
      });
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable("processed_events");
  },
};
