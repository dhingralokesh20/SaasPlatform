
"use strict";

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(`
      ALTER TYPE "enum_notification_retry_jobs_status"
      ADD VALUE IF NOT EXISTS 'DLQ_PENDING';
    `);
  },

  async down() {
    // PostgreSQL does not support DROP VALUE for enums.
    // Intentionally irreversible without rebuilding the enum.
  },
};
