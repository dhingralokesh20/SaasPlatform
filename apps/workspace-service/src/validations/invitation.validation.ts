import { z } from "zod";

// Invitation tokens are 32 random bytes, hex encoded.
const invitationToken = z
  .string()
  .trim()
  .regex(/^[0-9a-f]{64}$/i, "Invalid invitation token");

export const organizationParamsSchema = z.object({
  organizationId: z.uuid(),
});

export const invitationParamsSchema = z.object({
  organizationId: z.uuid(),
  invitationId: z.uuid(),
});

export const createInvitationSchema = z
  .object({
    // Per-recipient email validation happens in the service so every
    // invalid recipient is reported at once.
    emails: z.array(z.string().trim().min(1).max(254)).min(1).max(20),
  })
  .strict();

export const listInvitationsQuerySchema = z
  .object({
    status: z.enum(["PENDING", "ACCEPTED", "EXPIRED", "REVOKED"]).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .strict();

export const getInvitationContextSchema = z
  .object({
    token: invitationToken,
  })
  .strict();

export const acceptInvitationSchema = z
  .object({
    token: invitationToken,
  })
  .strict();
