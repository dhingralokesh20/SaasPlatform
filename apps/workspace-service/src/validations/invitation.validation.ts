import { z } from "zod";

export const createInvitationSchema = z
  .object({
    emails: z.array(z.string().trim()).min(1).max(20),
  })
  .strict();

export const getInvitationContextSchema = z
  .object({
    token: z.string().trim().min(1),
  })
  .strict();

export const acceptInvitationSchema = z
  .object({
    token: z.string().trim().min(1),
  })
  .strict();
