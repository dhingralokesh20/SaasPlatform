import { z } from "zod";

const OriginalKafkaMessageSchema = z.object({
  topic: z.enum(["identity.events", "workspace.events"]),
  partition: z.number().int().nonnegative(),
  offset: z.string().regex(/^\d+$/),
  keyBase64: z.string().nullable(),
  valueBase64: z.string().nullable(),
  timestamp: z.string(),
  headers: z.record(z.string(), z.array(z.string())).optional(),
});

export const RetryEnvelopeSchema = z.object({
  retryId: z.string().min(1),
  original: OriginalKafkaMessageSchema,
  attempt: z.union([z.literal(2), z.literal(3), z.literal(4)]),
  nextAttemptAt: z.string().datetime(),
  failure: z.object({
    code: z.string().min(1),
    failedAt: z.string().datetime(),
  }),
});

export type ValidatedRetryEnvelope = z.infer<typeof RetryEnvelopeSchema>;
