import { literal, Op, WhereOptions } from "sequelize";
import { BaseRepository } from "./base.repository";
import { RepositoryOptions } from "../types/repository.types";
import { Invitation, Membership } from "../db/models";
import { ASSOCIATIONS } from "../db/association";

export type InvitationStatus = Invitation["status"];

// Filter values accepted by the listing API. EXPIRED includes PENDING rows
// whose expiry has passed but that have not been marked EXPIRED yet.
export type InvitationStatusFilter =
  | "PENDING"
  | "ACCEPTED"
  | "EXPIRED"
  | "REVOKED";

const statusFilter = (status: InvitationStatusFilter): WhereOptions => {
  const now = new Date();

  switch (status) {
    case "PENDING":
      return { status: "PENDING", expiresAt: { [Op.gt]: now } };
    case "EXPIRED":
      return {
        [Op.or]: [
          { status: "EXPIRED" },
          { status: "PENDING", expiresAt: { [Op.lte]: now } },
        ],
      };
    default:
      return { status };
  }
};

export class InvitationRepository extends BaseRepository<Invitation> {
  constructor() {
    super(Invitation);
  }

  async createInvitation(
    data: {
      organizationId: string;
      email: string;
      invitedBy: string;
      tokenHash: string;
      expiresAt: Date;
    },
    options?: RepositoryOptions,
  ) {
    return this.create(
      {
        organizationId: data.organizationId,
        email: data.email,
        invitedBy: data.invitedBy,
        tokenHash: data.tokenHash,
        expiresAt: data.expiresAt,
        status: "PENDING",
        lastSentAt: new Date(),
        resendCount: 0,
      },
      options,
    );
  }

  async findPendingInvitation(
    organizationId: string,
    email: string,
    options?: RepositoryOptions,
  ) {
    return this.model.findOne({
      where: {
        organizationId,
        email,
        status: "PENDING",
      },
      transaction: options?.transaction,
    });
  }

  /** Unexpired PENDING invitations for any of the given emails. */
  async findActivePendingByEmails(
    organizationId: string,
    emails: string[],
    options?: RepositoryOptions,
  ) {
    return this.model.findAll({
      where: {
        organizationId,
        email: { [Op.in]: emails },
        status: "PENDING",
        expiresAt: { [Op.gt]: new Date() },
      },
      transaction: options?.transaction,
    });
  }

  /**
   * Persists the EXPIRED transition for lapsed PENDING invitations so they
   * no longer occupy the unique pending-invitation slot.
   */
  async expireLapsedPending(
    organizationId: string,
    emails: string[],
    options?: RepositoryOptions,
  ) {
    return this.update(
      {
        organizationId,
        email: { [Op.in]: emails },
        status: "PENDING",
        expiresAt: { [Op.lte]: literal("NOW()") },
      },
      { status: "EXPIRED" },
      options,
    );
  }

  /** Conditional PENDING -> EXPIRED for one lapsed invitation. */
  async markExpired(id: string, options?: RepositoryOptions) {
    return this.update(
      {
        id,
        status: "PENDING",
        expiresAt: { [Op.lte]: literal("NOW()") },
      },
      { status: "EXPIRED" },
      options,
    );
  }

  async findByTokenHash(tokenHash: string, options?: RepositoryOptions) {
    return this.findOne({ tokenHash }, options);
  }

  // Always scoped by organization so one tenant can never address another
  // tenant's invitation by id.
  async findByIdInOrganization(
    id: string,
    organizationId: string,
    options?: RepositoryOptions,
  ) {
    return this.findOne({ id, organizationId }, options);
  }

  async listByOrganization(
    organizationId: string,
    params: {
      status?: InvitationStatusFilter;
      limit: number;
      offset: number;
    },
    options?: RepositoryOptions,
  ) {
    return this.model.findAndCountAll({
      where: {
        organizationId,
        ...(params.status ? statusFilter(params.status) : {}),
      },
      attributes: { exclude: ["tokenHash"] },
      include: [
        {
          model: Membership,
          as: ASSOCIATIONS.Invitation.Inviter,
          attributes: ["id", "email"],
          required: false,
        },
      ],
      order: [
        ["createdAt", "DESC"],
        ["id", "DESC"],
      ],
      limit: params.limit,
      offset: params.offset,
      transaction: options?.transaction,
    });
  }
}

export const invitationRepository = new InvitationRepository();
