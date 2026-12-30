import { z } from "zod";

const nonBlank = z.string().regex(/\S/);
const timestamp = z.iso.datetime({ offset: true });
const webUrl = z.url({ protocol: /^https?$/ });
const year = z.string().regex(/^\d{4}$/);

const EventMetadataSchema = z.object({
  eventId: nonBlank,
  aggregateId: nonBlank.nullable(),
  schemaVersion: z.literal(1),
  publishedAt: timestamp,
  source: nonBlank,
});

const EncryptedOtpSchema = z.object({
  version: z.literal(1),
  algorithm: z.literal("aes-256-gcm"),
  keyVersion: z.number().int().positive(),
  iv: z.base64().min(1),
  authTag: z.base64().min(1),
  ciphertext: z.base64().min(1),
});

export const OtpRequestedEventSchema = EventMetadataSchema.extend({
  eventType: z.literal("OTP_REQUESTED"),
  aggregateType: z.literal("USER"),
  payload: z.object({
    email: z.email(),
    encryptedOtp: EncryptedOtpSchema,
    year,
  }),
});

export const PasswordResetRequestedEventSchema =
  EventMetadataSchema.extend({
    eventType: z.literal("PASSWORD_RESET_REQUESTED"),
    aggregateType: z.literal("USER"),
    payload: z.object({
      email: z.email(),
      resetUrl: webUrl,
      year,
    }),
  });

export const InvitationCreatedEventSchema = EventMetadataSchema.extend({
  eventType: z.literal("INVITATION_CREATED"),
  aggregateType: z.literal("INVITATION"),
  payload: z.object({
    invitationId: nonBlank,
    organizationId: nonBlank,
    email: z.email(),
    invitedBy: nonBlank,
    invitationUrl: webUrl,
    expiresAt: timestamp,
  }),
});

// Exported separately so the producer can validate the payload before it is
// written to the outbox, not only consumers after it is published.
export const UserRegisteredPayloadSchema = z.object({
  userId: z.uuid(),
  email: z.email(),
  firstName: z.string().max(255).nullable(),
  lastName: z.string().max(255).nullable(),
  status: z.enum(["ACTIVE", "INACTIVE", "SUSPENDED"]),
});

export const UserRegisteredEventSchema = EventMetadataSchema.extend({
  eventType: z.literal("USER_REGISTERED"),
  aggregateType: z.literal("USER"),
  aggregateId: z.uuid(),
  payload: UserRegisteredPayloadSchema,
}).refine((event) => event.aggregateId === event.payload.userId, {
  message: "aggregateId must match payload.userId",
  path: ["aggregateId"],
});

export const EventSchema = z.discriminatedUnion("eventType", [
  OtpRequestedEventSchema,
  PasswordResetRequestedEventSchema,
  InvitationCreatedEventSchema,
  UserRegisteredEventSchema,
]);

export type ValidatedEvent = z.infer<typeof EventSchema>;
