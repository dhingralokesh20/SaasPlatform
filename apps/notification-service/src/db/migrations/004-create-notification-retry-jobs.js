"use strict";

const { DataTypes } = require("sequelize");

module.exports = {
  async up(queryInterface) {
    await queryInterface.createTable("notification_retry_jobs", {
      id: {
        type: DataTypes.UUID,
        allowNull: false,
        primaryKey: true,
        defaultValue: DataTypes.UUIDV4,
      },

      consumerGroup: {
        type: DataTypes.STRING,
        allowNull: false,
      },

      sourceTopic: {
        type: DataTypes.STRING,
        allowNull: false,
      },

      sourcePartition: {
        type: DataTypes.INTEGER,
        allowNull: false,
      },

      sourceOffset: {
        type: DataTypes.BIGINT,
        allowNull: false,
      },

      originalMessage: {
        type: DataTypes.JSONB,
        allowNull: false,
      },

      status: {
        type: DataTypes.ENUM(
          "PENDING",
          "PROCESSING",
          "COMPLETED",
          "DEAD_LETTERED",
        ),
        allowNull: false,
        defaultValue: "PENDING",
      },

      attempts: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 1,
      },

      nextAttemptAt: {
        type: DataTypes.DATE,
        allowNull: false,
      },

      lockedUntil: {
        type: DataTypes.DATE,
        allowNull: true,
      },

      lastErrorCode: {
        type: DataTypes.STRING,
        allowNull: true,
      },

      completedAt: {
        type: DataTypes.DATE,
        allowNull: true,
      },

      claimToken: {
        type: DataTypes.UUID,
        allowNull: true,
      },
      createdAt: {
        type: DataTypes.DATE,
        allowNull: false,
        defaultValue: DataTypes.NOW,
      },

      updatedAt: {
        type: DataTypes.DATE,
        allowNull: false,
        defaultValue: DataTypes.NOW,
      },
    });

    await queryInterface.addIndex("notification_retry_jobs", {
      name: "notification_retry_jobs_source_unique",
      unique: true,
      fields: [
        "consumerGroup",
        "sourceTopic",
        "sourcePartition",
        "sourceOffset",
      ],
    });

    await queryInterface.addIndex("notification_retry_jobs", {
      name: "notification_retry_jobs_due_idx",
      fields: ["status", "nextAttemptAt"],
    });

    await queryInterface.addIndex("notification_retry_jobs", {
      name: "notification_retry_jobs_lease_idx",
      fields: ["status", "lockedUntil"],
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable("notification_retry_jobs");

    await queryInterface.sequelize.query(
      'DROP TYPE IF EXISTS "enum_notification_retry_jobs_status";',
    );
  },
};
