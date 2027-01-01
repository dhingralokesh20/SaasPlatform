"use strict";

const { DataTypes } = require("sequelize");

// Additive hardening of the invitation lifecycle:
// - resend/revoke bookkeeping columns;
// - a unique index on tokenHash (acceptance looks invitations up by it);
// - a partial unique index so at most one PENDING invitation exists per
//   organization and email, enforced by PostgreSQL under concurrency;
// - a listing index for the per-organization invitation view.
//
// The partial index cannot be created while duplicates exist, so existing
// rows are cleaned up first. These status updates are not reverted by down().
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.addColumn(
        "invitations",
        "lastSentAt",
        { type: DataTypes.DATE, allowNull: true },
        { transaction },
      );

      await queryInterface.addColumn(
        "invitations",
        "resendCount",
        { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
        { transaction },
      );

      await queryInterface.addColumn(
        "invitations",
        "revokedAt",
        { type: DataTypes.DATE, allowNull: true },
        { transaction },
      );

      await queryInterface.sequelize.query(
        `UPDATE invitations SET "lastSentAt" = "createdAt" WHERE "lastSentAt" IS NULL;`,
        { transaction },
      );

      // Lapsed PENDING invitations become EXPIRED so they stop blocking
      // reinvitation.
      await queryInterface.sequelize.query(
        `UPDATE invitations
            SET status = 'EXPIRED', "updatedAt" = NOW()
          WHERE status = 'PENDING' AND "expiresAt" <= NOW();`,
        { transaction },
      );

      // Duplicates created by the earlier check-then-insert race: keep the
      // newest PENDING invitation per organization and email.
      await queryInterface.sequelize.query(
        `UPDATE invitations i
            SET status = 'INVALID', "updatedAt" = NOW()
           FROM (
             SELECT id,
                    ROW_NUMBER() OVER (
                      PARTITION BY "organizationId", email
                      ORDER BY "createdAt" DESC, id DESC
                    ) AS rank
               FROM invitations
              WHERE status = 'PENDING'
           ) ranked
          WHERE i.id = ranked.id AND ranked.rank > 1;`,
        { transaction },
      );

      await queryInterface.addIndex("invitations", {
        fields: ["tokenHash"],
        unique: true,
        name: "idx_invitations_token_hash",
        transaction,
      });

      await queryInterface.addIndex("invitations", {
        fields: ["organizationId", "email"],
        unique: true,
        where: { status: "PENDING" },
        name: "unique_pending_invitation_organization_email",
        transaction,
      });

      await queryInterface.addIndex("invitations", {
        fields: ["organizationId", "status", "createdAt"],
        name: "idx_invitations_organization_status_created_at",
        transaction,
      });
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      for (const name of [
        "idx_invitations_organization_status_created_at",
        "unique_pending_invitation_organization_email",
        "idx_invitations_token_hash",
      ]) {
        await queryInterface.removeIndex("invitations", name, { transaction });
      }

      for (const column of ["revokedAt", "resendCount", "lastSentAt"]) {
        await queryInterface.removeColumn("invitations", column, { transaction });
      }
    });
  },
};
