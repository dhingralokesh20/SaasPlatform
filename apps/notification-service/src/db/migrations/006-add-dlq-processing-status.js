"use strict";

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(`
      ALTER TYPE "enum_notification_retry_jobs_status"
      ADD VALUE IF NOT EXISTS 'DLQ_PROCESSING';
    `);
  },

  async down() {
    // PostgreSQL enum values are not safely removed in-place.
  },
};