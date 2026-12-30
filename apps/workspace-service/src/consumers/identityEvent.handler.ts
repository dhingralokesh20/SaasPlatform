import {
  EventTypes,
  UserRegisteredEventSchema,
  type UserRegisteredEvent,
} from "@worksphere/shared-contracts";
import { logger } from "../logger";
import { userProjectionService } from "../services/userProjection.service";

export type IdentityMessageOutcome =
  | "PROCESSED"
  // A valid event this service has no use for (OTP, password reset, ...).
  | "IGNORED"
  // A message that can never be processed. Workspace has no DLQ yet, so it
  // is logged and skipped rather than blocking the partition forever.
  | "REJECTED";

const parseJson = (value: Buffer | null): unknown => {
  if (value === null) {
    return undefined;
  }

  try {
    return JSON.parse(value.toString("utf8"));
  } catch {
    return undefined;
  }
};

const eventTypeOf = (input: unknown) =>
  typeof input === "object" &&
  input !== null &&
  typeof (input as { eventType?: unknown }).eventType === "string"
    ? (input as { eventType: string }).eventType
    : undefined;

/**
 * Handles one identity.events message. Resolves when the offset may be
 * committed; rejects (leaving the offset uncommitted, so Kafka redelivers)
 * when processing failed for a possibly transient reason.
 */
export async function handleIdentityMessage(
  value: Buffer | null,
  meta: { topic: string; partition: number; offset: string },
): Promise<IdentityMessageOutcome> {
  const input = parseJson(value);
  const eventType = eventTypeOf(input);

  if (eventType === undefined) {
    logger.error("Rejected unreadable identity event", {
      ...meta,
      reason: value === null ? "null_value" : "malformed_event",
    });
    return "REJECTED";
  }

  // Filtered on the envelope type only, so new identity event types do not
  // need a schema here to be safely ignored.
  if (eventType !== EventTypes.USER_REGISTERED) {
    logger.debug("Ignoring identity event", { ...meta, eventType });
    return "IGNORED";
  }

  const parsed = UserRegisteredEventSchema.safeParse(input);

  if (!parsed.success) {
    logger.error("Rejected invalid USER_REGISTERED event", {
      ...meta,
      reason: "invalid_event",
      issues: parsed.error.issues.map((issue) => issue.path.join(".")),
    });
    return "REJECTED";
  }

  const event = parsed.data as UserRegisteredEvent;
  const result = await userProjectionService.applyUserRegistered(event);

  logger.info("USER_REGISTERED applied to platform user projection", {
    ...meta,
    eventId: event.eventId,
    userId: event.payload.userId,
    result,
  });

  return "PROCESSED";
}
