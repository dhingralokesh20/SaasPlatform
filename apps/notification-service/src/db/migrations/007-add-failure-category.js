"use strict";

const { DataTypes } = require("sequelize");

module.exports = {
  async up(queryInterface) {
    await queryInterface.addColumn(
      "notification_retry_jobs",
      "failureCategory",
      {
        type: DataTypes.STRING(32),
        allowNull: true,
      },
    );
  },

  async down(queryInterface) {
    await queryInterface.removeColumn(
      "notification_retry_jobs",
      "failureCategory",
    );
  },
};