import { z } from "zod";
import { Transaction, UniqueConstraintError } from "sequelize";

import { AppError } from "../errors/AppError";
import {
  AlreadyMemberError,
  InvitationAlreadyAcceptedError,
  InvitationConflictError,
  InvitationEmailMismatchError,
  InvitationExpiredError,
  InvitationNotFoundError,
  InvitationNotPendingError,
  InvitationResendCooldownError,
  InvitationResendLimitReachedError,
  InvitationRevokedError,
  InvitationValidationFailedError,
  MembershipSuspendedError,
  OrganizationInactiveError,
  OrganizationMembershipNotFoundError,
  OrganizationNotFoundError,
  PlatformUserInactiveError,
  UserProjectionUnavailableError,
} from "../errors/ErrorConfig";
import {
  invitationRepository,
  InvitationStatusFilter,
} from "../repositories/invitation.repository";
import { membershipRepository } from "../repositories/membership.repository";
import { OrganizationRepository } from "../repositories/organization.repository";
import { platformUserRepository } from "../repositories/platformUserRepository";
import { generateInvitationToken, hashInvitationToken } from "../utils/crypto";
import { sequelize } from "../db/sequelize";
import { AggregateTypes, EventTypes } from "@worksphere/shared-contracts/dist";
import { outboxEventService } from "./outboxEvent.service";
import { Invitation } from "../db/models";
import { envConfig } from "../config/env.config";
import { logger } from "../logger";
import { RepositoryOptions } from "../types/repository.types";
import { INVITATION_RESEND_POLICY } from "../constants/rateLimit.constants";

/*
 * Locking strategy shared by every invitation mutation (create, accept,
 * revoke, resend). Locks are always taken in this order:
 *
 *   1. recipient advisory locks (pg_advisory_xact_lock), ascending key order
 *   2. invitation rows            (FOR UPDATE)
 *   3. organization row           (FOR SHARE)
 *   4. membership rows            (sender FOR SHARE, recipient FOR UPDATE)
 *
 * The advisory lock serializes all work on one (organization, recipient)
 * pair, so business rules are re-validated inside the transaction against
 * committed state; the fixed order rules out deadlocks between mutations.
 * Database constraints remain the last line of defence.
 */

const emailSchema = z.email();

const INVITATION_EXPIRY_DAYS = 7;

type InvitationValidationError = {
  email: string;
  code:
    | "INVALID_EMAIL"
    | "SELF_INVITATION"
    | "ALREADY_MEMBER"
    | "MEMBERSHIP_SUSPENDED"
    | "ALREADY_INVITED";
};

/** The member performing an organization-scoped mutation. */
export type InvitationActor = {
  membershipId: string;
  userId: string;
};

const normalizeEmail = (email: string) => email.trim().toLowerCase();

const isExpired = (invitation: Pick<Invitation, "expiresAt">) =>
  invitation.expiresAt.getTime() <= Date.now();

/** Status as users should see it: a lapsed PENDING invitation is EXPIRED. */
export const effectiveStatus = (
  invitation: Pick<Invitation, "status" | "expiresAt">,
) =>
  invitation.status === "PENDING" && isExpired(invitation)
    ? "EXPIRED"
    : invitation.status;

// Errors for invitations that can no longer be used. Thrown identically by
// the read-only context and the acceptance command.
const unusableInvitationError = (invitation: Invitation | null) => {
  if (!invitation) return InvitationNotFoundError;

  switch (effectiveStatus(invitation)) {
    case "PENDING":
      return null;
    case "ACCEPTED":
      return InvitationAlreadyAcceptedError;
    case "REVOKED":
      return InvitationRevokedError;
    case "EXPIRED":
      return InvitationExpiredError;
    default:
      return InvitationNotFoundError;
  }
};

/**
 * Generates a fresh opaque token. Only the hash is persisted on the
 * invitation; the raw token leaves this function solely inside the
 * invitation URL of the notification event and must never be logged.
 */
const issueToken = () => {
  const token = generateInvitationToken();

  return {
    tokenHash: hashInvitationToken(token),
    expiresAt: new Date(
      Date.now() + INVITATION_EXPIRY_DAYS * 24 * 60 * 60 * 1000,
    ),
    invitationUrl:
      `${envConfig.FRONTEND_URL}/accept-invitation?token=` +
      encodeURIComponent(token),
  };
};

const toInvitationView = (invitation: Invitation) => {
  const inviter = (invitation as Invitation & {
    inviter?: { id: string; email: string } | null;
  }).inviter;

  return {
    id: invitation.id,
    organizationId: invitation.organizationId,
    email: invitation.email,
    status: effectiveStatus(invitation),
    expiresAt: invitation.expiresAt,
    acceptedAt: invitation.acceptedAt,
    revokedAt: invitation.revokedAt ?? null,
    lastSentAt: invitation.lastSentAt ?? invitation.createdAt,
    resendCount: invitation.resendCount ?? 0,
    createdAt: invitation.createdAt,
    invitedBy: inviter
      ? { membershipId: inviter.id, email: inviter.email }
      : { membershipId: invitation.invitedBy, email: null },
  };
};

// Outcome of a mutation whose transaction must commit a status change
// (PENDING -> EXPIRED) before the caller receives an error.
type ExpiredOutcome = { status: "EXPIRED" };

export class InvitationService {
  private organizationRepository: OrganizationRepository;

  constructor() {
    this.organizationRepository = new OrganizationRepository();
  }

  private async createInvitationEvent(
    invitation: Invitation,
    invitationUrl: string,
    options: RepositoryOptions,
  ) {
    await outboxEventService.createEvent(
      {
        // Resends reuse INVITATION_CREATED: the payload is identical and the
        // notification consumer dedupes on eventId, so each send gets an email.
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
      options,
    );
  }

  /**
   * Organization status, locked FOR SHARE so it cannot be disabled until
   * the mutation commits.
   */
  private async lockActiveOrganization(
    organizationId: string,
    transaction: Transaction,
  ) {
    const organization = await this.organizationRepository.findById(
      organizationId,
      { transaction, lock: transaction.LOCK.SHARE },
    );

    if (!organization) {
      throw new AppError(OrganizationNotFoundError);
    }

    if (organization.status !== "ACTIVE") {
      throw new AppError(OrganizationInactiveError);
    }

    return organization;
  }

  /**
   * Re-checks, inside the mutation's transaction, what the route middleware
   * checked before it: the actor is an ACTIVE member of this ACTIVE
   * organization with an ACTIVE platform user. The membership is locked
   * FOR SHARE, so it cannot be suspended or removed until we commit.
   */
  private async assertActorAuthorized(
    organizationId: string,
    actor: InvitationActor,
    transaction: Transaction,
  ) {
    await this.lockActiveOrganization(organizationId, transaction);

    const membership = await membershipRepository.findById(actor.membershipId, {
      transaction,
      lock: transaction.LOCK.SHARE,
    });

    if (
      !membership ||
      membership.organizationId !== organizationId ||
      membership.userId !== actor.userId ||
      membership.status !== "ACTIVE"
    ) {
      throw new AppError(OrganizationMembershipNotFoundError);
    }

    const platformUser = await platformUserRepository.findPlatformUserById(
      actor.userId,
      { transaction },
    );

    if (!platformUser || platformUser.status !== "ACTIVE") {
      throw new AppError(PlatformUserInactiveError);
    }
  }

  /**
   * Recipient checks. Run inside the creation transaction after the
   * recipient locks are held, so no concurrent accept/create/revoke for these
   * recipients can change the outcome before we commit. Membership checks
   * use any status so a suspended member cannot be re-admitted through an
   * invitation.
   */
  private async validateRecipients(
    organizationId: string,
    emails: string[],
    invitedByEmail: string,
    options?: RepositoryOptions,
  ) {
    const errors: InvitationValidationError[] = [];
    const candidates: string[] = [];

    for (const email of emails) {
      if (!emailSchema.safeParse(email).success) {
        errors.push({ email, code: "INVALID_EMAIL" });
      } else if (email === normalizeEmail(invitedByEmail)) {
        errors.push({ email, code: "SELF_INVITATION" });
      } else {
        candidates.push(email);
      }
    }

    if (candidates.length === 0) {
      return errors;
    }

    // Sequential: both reads must run on the transaction's connection.
    const memberships =
      await membershipRepository.findMembershipsByEmailsAndOrganization(
        candidates,
        organizationId,
        options,
      );
    const pending = await invitationRepository.findActivePendingByEmails(
      organizationId,
      candidates,
      options,
    );

    for (const email of candidates) {
      const membership = memberships.find((m) => m.email === email);

      if (membership?.status === "ACTIVE") {
        errors.push({ email, code: "ALREADY_MEMBER" });
      } else if (membership?.status === "SUSPENDED") {
        errors.push({ email, code: "MEMBERSHIP_SUSPENDED" });
      } else if (pending.some((invitation) => invitation.email === email)) {
        errors.push({ email, code: "ALREADY_INVITED" });
      }
    }

    return errors;
  }

  async createInvitations(data: {
    organizationId: string;
    emails: string[];
    invitedBy: string;
    invitedByUserId: string;
    invitedByEmail: string;
  }) {
    // Normalize and remove duplicate emails. Request order is kept for the
    // response; deadlock safety comes from the sorted recipient locks, which
    // are all held before any row is written.
    const normalizedEmails = [...new Set(data.emails.map(normalizeEmail))];

    const actor = { membershipId: data.invitedBy, userId: data.invitedByUserId };

    let invitations: Invitation[];

    try {
      // Validate and create atomically: all-or-nothing, against the state
      // committed by any concurrent mutation for these recipients.
      invitations = await sequelize.transaction(async (transaction) => {
        await invitationRepository.lockRecipients(
          data.organizationId,
          normalizedEmails,
          { transaction },
        );

        // Lapsed PENDING rows would otherwise hold the unique pending slot.
        // Rolled back with everything else if validation fails below.
        await invitationRepository.expireLapsedPending(
          data.organizationId,
          normalizedEmails,
          { transaction },
        );

        await this.assertActorAuthorized(data.organizationId, actor, transaction);

        const validationErrors = await this.validateRecipients(
          data.organizationId,
          normalizedEmails,
          data.invitedByEmail,
          { transaction },
        );

        // Do not create any invitation if validation fails.
        if (validationErrors.length > 0) {
          throw new AppError({
            ...InvitationValidationFailedError,
            data: {
              errors: validationErrors,
            },
          });
        }

        const created: Invitation[] = [];

        for (const email of normalizedEmails) {
          const { tokenHash, expiresAt, invitationUrl } = issueToken();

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

          await this.createInvitationEvent(invitation, invitationUrl, {
            transaction,
          });

          created.push(invitation);
        }

        return created;
      });
    } catch (error) {
      if (!(error instanceof UniqueConstraintError)) {
        throw error;
      }

      // Only reachable if a pending invitation was written without the
      // recipient lock (e.g. by an older release during a rolling deploy):
      // the partial unique index rejected ours and the batch rolled back.
      const conflicts = await this.validateRecipients(
        data.organizationId,
        normalizedEmails,
        data.invitedByEmail,
      );

      if (conflicts.length > 0) {
        throw new AppError({
          ...InvitationValidationFailedError,
          data: { errors: conflicts },
        });
      }

      throw new AppError(InvitationConflictError);
    }

    return {
      total: invitations.length,
      invited: invitations.length,
      skipped: 0,
      results: invitations.map((invitation) => ({
        email: invitation.email,
        status: "INVITED" as const,
        invitationId: invitation.id,
      })),
    };
  }

  async listInvitations(data: {
    organizationId: string;
    status?: InvitationStatusFilter;
    limit: number;
    offset: number;
  }) {
    const { rows, count } = await invitationRepository.listByOrganization(
      data.organizationId,
      {
        status: data.status,
        limit: data.limit,
        offset: data.offset,
      },
    );

    return {
      items: rows.map(toInvitationView),
      total: count,
      limit: data.limit,
      offset: data.offset,
    };
  }

  /**
   * Locks an invitation of the organization for a sender-side mutation:
   * recipient advisory lock first (the email is immutable, so an unlocked
   * read is enough to find it), then the row itself.
   */
  private async lockInvitationById(
    organizationId: string,
    invitationId: string,
    transaction: Transaction,
  ) {
    const unlocked = await invitationRepository.findByIdInOrganization(
      invitationId,
      organizationId,
      { transaction },
    );

    if (!unlocked) {
      throw new AppError(InvitationNotFoundError);
    }

    await invitationRepository.lockRecipients(organizationId, [unlocked.email], {
      transaction,
    });

    const invitation = await invitationRepository.findByIdInOrganization(
      invitationId,
      organizationId,
      { transaction, lock: transaction.LOCK.UPDATE },
    );

    if (!invitation) {
      throw new AppError(InvitationNotFoundError);
    }

    return invitation;
  }

  async revokeInvitation(data: {
    organizationId: string;
    invitationId: string;
    actor: InvitationActor;
  }) {
    const outcome = await sequelize.transaction(
      async (transaction) => {
        // Serializes with concurrent accept/resend/revoke.
        const invitation = await this.lockInvitationById(
          data.organizationId,
          data.invitationId,
          transaction,
        );

        await this.assertActorAuthorized(
          data.organizationId,
          data.actor,
          transaction,
        );

        // A repeated revoke (double click, retry) is a no-op.
        if (invitation.status === "REVOKED") {
          return { status: "REVOKED" as const, invitation };
        }

        // EXPIRED is terminal: a lapsed invitation is recorded as EXPIRED,
        // never turned into REVOKED.
        if (effectiveStatus(invitation) === "EXPIRED") {
          await invitationRepository.markExpired(invitation.id, { transaction });
          return { status: "EXPIRED" as const };
        }

        if (invitation.status !== "PENDING") {
          throw new AppError(InvitationNotPendingError);
        }

        invitation.status = "REVOKED";
        invitation.revokedAt = new Date();

        await invitation.save({ transaction });

        return { status: "REVOKED" as const, invitation };
      },
    );

    if (outcome.status === "EXPIRED") {
      throw new AppError(InvitationExpiredError);
    }

    return toInvitationView(outcome.invitation);
  }

  /**
   * Re-sends a pending invitation with a new token. The new hash replaces
   * the old one in the same transaction as the new outbox event, so the
   * previous link stops working exactly when the replacement is committed.
   */
  async resendInvitation(data: {
    organizationId: string;
    invitationId: string;
    actor: InvitationActor;
  }) {
    const invitation = await sequelize.transaction(async (transaction) => {
      const invitation = await this.lockInvitationById(
        data.organizationId,
        data.invitationId,
        transaction,
      );

      await this.assertActorAuthorized(
        data.organizationId,
        data.actor,
        transaction,
      );

      if (invitation.status !== "PENDING") {
        throw new AppError(InvitationNotPendingError);
      }

      // Expired invitations are not revived; the UI re-invites instead,
      // which creates a new invitation record.
      if (isExpired(invitation)) {
        throw new AppError(InvitationExpiredError);
      }

      const lastSentAt = (invitation.lastSentAt ?? invitation.createdAt).getTime();
      const cooldownMs = INVITATION_RESEND_POLICY.cooldownSeconds * 1000;

      if (Date.now() - lastSentAt < cooldownMs) {
        throw new AppError({
          ...InvitationResendCooldownError,
          data: {
            retryAfterSeconds: Math.ceil(
              (lastSentAt + cooldownMs - Date.now()) / 1000,
            ),
          },
        });
      }

      if ((invitation.resendCount ?? 0) >= INVITATION_RESEND_POLICY.maxResends) {
        throw new AppError(InvitationResendLimitReachedError);
      }

      // Same recipient rules as creation: no email to active or suspended
      // members.
      const membership =
        await membershipRepository.findMembershipByEmailAndOrganization(
          invitation.email,
          invitation.organizationId,
          { transaction },
        );

      if (membership?.status === "ACTIVE") {
        throw new AppError(AlreadyMemberError);
      }

      if (membership?.status === "SUSPENDED") {
        throw new AppError(MembershipSuspendedError);
      }

      const { tokenHash, expiresAt, invitationUrl } = issueToken();

      invitation.tokenHash = tokenHash;
      invitation.expiresAt = expiresAt;
      invitation.lastSentAt = new Date();
      invitation.resendCount = (invitation.resendCount ?? 0) + 1;

      await invitation.save({ transaction });

      await this.createInvitationEvent(invitation, invitationUrl, {
        transaction,
      });

      return invitation;
    });

    return toInvitationView(invitation);
  }

  /**
   * Resolves the read-only context needed to render the invitation
   * acceptance page. Does not create any membership - the final acceptance
   * is a separate step that re-validates everything.
   */
  async getInvitationContext(data: {
    token: string;
    user?: { email: string };
  }) {
    const tokenHash = hashInvitationToken(data.token);

    const invitation = await invitationRepository.findByTokenHash(tokenHash);

    const unusable = unusableInvitationError(invitation);

    if (unusable) {
      if (unusable === InvitationExpiredError) {
        await invitationRepository.markExpired(invitation!.id);
      }

      throw new AppError(unusable);
    }

    const organization = await this.organizationRepository.findById(
      invitation!.organizationId,
    );

    if (!organization) {
      throw new AppError(InvitationNotFoundError);
    }

    if (organization.status !== "ACTIVE") {
      throw new AppError(OrganizationInactiveError);
    }

    const authenticated = !!data.user;
    const emailMatches = authenticated
      ? normalizeEmail(data.user!.email) === normalizeEmail(invitation!.email)
      : false;

    return {
      invitationId: invitation!.id,
      email: invitation!.email,
      organization: {
        id: organization.id,
        name: organization.name,
      },
      expiresAt: invitation!.expiresAt,
      authenticated,
      emailMatches,
      ...(authenticated && { currentUserEmail: data.user!.email }),
    };
  }

  /**
   * Organization and projected-user checks shared by a first acceptance and
   * an idempotent repeat, so a repeat never reports success for a disabled
   * organization or an inactive user.
   */
  private async assertRecipientCanJoin(
    invitation: Invitation,
    userId: string,
    transaction: Transaction,
  ) {
    // Shared lock: the organization cannot be disabled until we commit.
    await this.lockActiveOrganization(invitation.organizationId, transaction);

    const platformUser = await platformUserRepository.findPlatformUserById(
      userId,
      { transaction },
    );

    if (!platformUser) {
      // Projection lag after registration (USER_REGISTERED not consumed
      // yet), or a consumer outage. Identifiers only: no email or token.
      logger.warn("Invitation acceptance blocked: user projection missing", {
        userId,
        invitationId: invitation.id,
        organizationId: invitation.organizationId,
      });

      throw new AppError(UserProjectionUnavailableError);
    }

    if (platformUser.status !== "ACTIVE") {
      throw new AppError(PlatformUserInactiveError);
    }
  }

  /**
   * Accepts an invitation for the authenticated user. Every check is
   * re-evaluated under the shared lock order, and the membership change and
   * invitation transition commit together. Nothing is consumed when a check
   * fails.
   */
  async acceptInvitation(data: {
    token: string;
    userId: string;
    userEmail: string;
  }) {
    const tokenHash = hashInvitationToken(data.token);
    const userEmail = normalizeEmail(data.userEmail);

    let outcome:
      | { status: "ACCEPTED"; membershipId: string; organizationId: string; alreadyAccepted: boolean }
      | ExpiredOutcome;

    try {
      outcome = await sequelize.transaction(async (transaction) => {
        const unlocked = await invitationRepository.findByTokenHash(tokenHash, {
          transaction,
        });

        if (!unlocked) {
          throw new AppError(InvitationNotFoundError);
        }

        // Same recipient lock as creation, revoke and resend, taken before
        // any row lock.
        await invitationRepository.lockRecipients(
          unlocked.organizationId,
          [unlocked.email],
          { transaction },
        );

        // Re-read under the row lock: a concurrent resend may have replaced
        // the token hash, and a concurrent accept or revoke the status.
        const invitation = await invitationRepository.findByTokenHash(
          tokenHash,
          { transaction, lock: transaction.LOCK.UPDATE },
        );

        const unusable = unusableInvitationError(invitation);

        // Duplicate submission by the same recipient after a successful
        // accept: report the existing membership instead of failing, but
        // only while the organization and user are still active.
        if (
          unusable === InvitationAlreadyAcceptedError &&
          normalizeEmail(invitation!.email) === userEmail
        ) {
          const membership =
            await membershipRepository.findAnyMembershipByUserAndOrganization(
              data.userId,
              invitation!.organizationId,
              { transaction },
            );

          if (membership?.status === "ACTIVE") {
            await this.assertRecipientCanJoin(invitation!, data.userId, transaction);

            return {
              status: "ACCEPTED" as const,
              membershipId: membership.id,
              organizationId: membership.organizationId,
              alreadyAccepted: true,
            };
          }
        }

        if (unusable === InvitationExpiredError) {
          // Persist the transition; committed by returning, not throwing.
          await invitationRepository.markExpired(invitation!.id, { transaction });
          return { status: "EXPIRED" as const };
        }

        if (unusable) {
          throw new AppError(unusable);
        }

        if (normalizeEmail(invitation!.email) !== userEmail) {
          throw new AppError(InvitationEmailMismatchError);
        }

        await this.assertRecipientCanJoin(invitation!, data.userId, transaction);

        const membership =
          await membershipRepository.findAnyMembershipByUserAndOrganization(
            data.userId,
            invitation!.organizationId,
            { transaction, lock: transaction.LOCK.UPDATE },
          );

        if (membership?.status === "ACTIVE") {
          throw new AppError(AlreadyMemberError);
        }

        // Suspension is an administrative decision; an invitation must not
        // silently lift it.
        if (membership?.status === "SUSPENDED") {
          throw new AppError(MembershipSuspendedError);
        }

        // Another account already holds an active membership under this email.
        const emailMembership =
          await membershipRepository.findMembershipByEmailAndOrganization(
            userEmail,
            invitation!.organizationId,
            { transaction },
          );

        if (emailMembership && emailMembership.status !== "REMOVED" && emailMembership.id !== membership?.id) {
          throw new AppError(
            emailMembership.status === "SUSPENDED"
              ? MembershipSuspendedError
              : AlreadyMemberError,
          );
        }

        let membershipId: string;

        if (membership) {
          // REMOVED: a new explicit invitation, accepted by the invited
          // recipient, re-admits the user (see ADR-012 policy notes).
          membership.status = "ACTIVE";
          membership.email = userEmail;
          await membership.save({ transaction });
          membershipId = membership.id;
        } else {
          const created = await membershipRepository.createMembership(
            {
              userId: data.userId,
              organizationId: invitation!.organizationId,
              email: userEmail,
              status: "ACTIVE",
            },
            { transaction },
          );
          membershipId = created.id;
        }

        invitation!.status = "ACCEPTED";
        invitation!.acceptedAt = new Date();

        await invitation!.save({ transaction });

        return {
          status: "ACCEPTED" as const,
          membershipId,
          organizationId: invitation!.organizationId,
          alreadyAccepted: false,
        };
      });
    } catch (error) {
      // unique_membership_user_organization: a membership appeared between
      // our read and insert. The transaction rolled back, so the invitation
      // is still PENDING.
      if (error instanceof UniqueConstraintError) {
        throw new AppError(AlreadyMemberError);
      }

      throw error;
    }

    if (outcome.status === "EXPIRED") {
      throw new AppError(InvitationExpiredError);
    }

    return {
      membershipId: outcome.membershipId,
      organizationId: outcome.organizationId,
      alreadyAccepted: outcome.alreadyAccepted,
    };
  }
}

export const invitationService = new InvitationService();
