import { z } from "zod";

import { AppError } from "../errors/AppError";
import {
  AlreadyMemberError,
  InvitationEmailMismatchError,
  InvitationExpiredError,
  InvitationNotFoundError,
  InvitationValidationFailedError,
} from "../errors/ErrorConfig";
import { invitationRepository } from "../repositories/invitation.repository";
import { membershipRepository } from "../repositories/membership.repository";
import { OrganizationRepository } from "../repositories/organization.repository";
import { generateInvitationToken, hashInvitationToken } from "../utils/crypto";
import { sequelize } from "../db/sequelize";
import { AggregateTypes, EventTypes } from "@worksphere/shared-contracts/dist";
import { outboxEventService } from "./outboxEvent.service";
import { Invitation } from "../db/models";
import { envConfig } from "../config/env.config";

const emailSchema = z.email();

const INVITATION_EXPIRY_DAYS = 7;

type InvitationValidationError = {
  email: string;
  code:
    | "INVALID_EMAIL"
    | "SELF_INVITATION"
    | "ALREADY_MEMBER"
    | "ALREADY_INVITED";
};

export class InvitationService {
  private organizationRepository: OrganizationRepository;

  constructor() {
    this.organizationRepository = new OrganizationRepository();
  }

  async createInvitations(data: {
    organizationId: string;
    emails: string[];
    invitedBy: string;
    invitedByEmail: string;
  }) {
    // Normalize and remove duplicate emails.
    const normalizedEmails = [
      ...new Set(data.emails.map((email) => email.trim().toLowerCase())),
    ];

    const validationErrors: InvitationValidationError[] = [];

    // Validate all emails before creating any invitation.
    for (const email of normalizedEmails) {
      const emailValidation = emailSchema.safeParse(email);

      if (!emailValidation.success) {
        validationErrors.push({
          email,
          code: "INVALID_EMAIL",
        });
        continue;
      }

      // Prevent users from inviting themselves.
      if (email === data.invitedByEmail.trim().toLowerCase()) {
        validationErrors.push({
          email,
          code: "SELF_INVITATION",
        });
        continue;
      }

      // Prevent inviting an existing  organization member.
      const existingMembership =
        await membershipRepository.findMembershipByEmailAndOrganization(
          email,
          data.organizationId,
        );

      if (existingMembership) {
        validationErrors.push({
          email,
          code: "ALREADY_MEMBER",
        });
        continue;
      }

      // Prevent duplicate pending invitations.
      const existingInvitation =
        await invitationRepository.findPendingInvitation(
          data.organizationId,
          email,
        );

      if (existingInvitation) {
        validationErrors.push({
          email,
          code: "ALREADY_INVITED",
        });
        continue;
      }
    }

    // Do not create any invitation if validation fails.
    if (validationErrors.length > 0) {
      throw new AppError({
        ...InvitationValidationFailedError,
        data: {
          errors: validationErrors,
        },
      });
    }

    const invitations: Array<{
      invitation: Invitation;
      token: string;
    }> = [];

    // Create invitations and outbox events atomically.
    await sequelize.transaction(async (transaction) => {
      for (const email of normalizedEmails) {
        const token = generateInvitationToken();
        const tokenHash = hashInvitationToken(token);

        const expiresAt = new Date(
          Date.now() + INVITATION_EXPIRY_DAYS * 24 * 60 * 60 * 1000,
        );

        const invitation = await invitationRepository.createInvitation(
          {
            organizationId: data.organizationId,
            email,
            invitedBy: data.invitedBy,
            tokenHash,
            expiresAt,
          },
          {
            transaction,
          },
        );
        const invitationUrl =
          `${envConfig.FRONTEND_URL}/accept-invitation?token=` +
          encodeURIComponent(token);

        await outboxEventService.createEvent(
          {
            eventType: EventTypes.INVITATION_CREATED,
            aggregateType: AggregateTypes.INVITATION,
            aggregateId: invitation.id,
            payload: {
              invitationId: invitation.id,
              organizationId: invitation.organizationId,
              email: invitation.email,
              invitationUrl,
              invitedBy: invitation.invitedBy,
              expiresAt: invitation.expiresAt.toISOString(),
            },
          },
          {
            transaction,
          },
        );

        invitations.push({
          invitation,
          token,
        });
      }
    });

    return {
      total: invitations.length,
      invited: invitations.length,
      skipped: 0,
      results: invitations.map(({ invitation }) => ({
        email: invitation.email,
        status: "INVITED" as const,
        invitationId: invitation.id,
      })),
    };
  }

  /**
   * Resolves the read-only context needed to render the invitation
   * acceptance page. Does not mutate the invitation or create any
   * membership - the final acceptance is a separate step.
   */
  async getInvitationContext(data: {
    token: string;
    user?: { email: string };
  }) {
    const tokenHash = hashInvitationToken(data.token);

    const invitation = await invitationRepository.findByTokenHash(tokenHash);

    if (!invitation || invitation.status !== "PENDING") {
      throw new AppError(InvitationNotFoundError);
    }

    if (invitation.expiresAt.getTime() <= Date.now()) {
      throw new AppError(InvitationExpiredError);
    }

    const organization = await this.organizationRepository.findById(
      invitation.organizationId,
    );

    if (!organization) {
      throw new AppError(InvitationNotFoundError);
    }

    const authenticated = !!data.user;
    const emailMatches = authenticated
      ? data.user!.email.trim().toLowerCase() ===
        invitation.email.trim().toLowerCase()
      : false;

    return {
      email: invitation.email,
      organization: {
        id: organization.id,
        name: organization.name,
      },
      expiresAt: invitation.expiresAt,
      authenticated,
      emailMatches,
      // ...(authenticated && { currentUserEmail: data.user!.email }),
    };
  }

  async acceptInvitation(data: {
    token: string;
    userId: string;
    userEmail: string;
  }) {
    const tokenHash = hashInvitationToken(data.token);

    return sequelize.transaction(async (transaction) => {
      const invitation = await invitationRepository.findByTokenHash(tokenHash, {
        transaction,
        lock: transaction.LOCK.UPDATE,
      });

      if (!invitation || invitation.status !== "PENDING") {
        throw new AppError(InvitationNotFoundError);
      }

      if (invitation.expiresAt.getTime() <= Date.now()) {
        throw new AppError(InvitationExpiredError);
      }

      if (
        invitation.email.trim().toLowerCase() !==
        data.userEmail.trim().toLowerCase()
      ) {
        throw new AppError(InvitationEmailMismatchError);
      }

      const existingMembership =
        await membershipRepository.findMembershipByEmailAndOrganization(
          data.userEmail.trim().toLowerCase(),
          invitation.organizationId,
          { transaction },
        );

      if (existingMembership) {
        throw new AppError(AlreadyMemberError);
      }

      const membership = await membershipRepository.createMembership(
        {
          userId: data.userId,
          organizationId: invitation.organizationId,
          email: data.userEmail.trim().toLowerCase(),
          status: "ACTIVE",
        },
        { transaction },
      );

      invitation.status = "ACCEPTED";
      invitation.acceptedAt = new Date();

      await invitation.save({ transaction });

      return {
        membershipId: membership.id,
        organizationId: membership.organizationId,
      };
    });
  }
}

export const invitationService = new InvitationService();
