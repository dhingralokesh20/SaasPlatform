import { handleOtpRequested } from "../handlers/identity/otp.handler";
import { handlePasswordResetRequested } from "../handlers/identity/passwordReset.handler";
import type { ValidatedEvent } from "@worksphere/shared-contracts";
import { PermanentEventError } from "../consumers/eventMessage";
import { logger } from "../logger";

export async function handleIdentityEvent(event: ValidatedEvent) {
  switch (event.eventType) {
    case "PASSWORD_RESET_REQUESTED":
      await handlePasswordResetRequested(event);
      break;
    case "OTP_REQUESTED":
      await handleOtpRequested(event);
      break;
    // Valid identity events consumed by other services, not by notification.
    // Acknowledged without side effects so they never reach the DLQ.
    case "USER_REGISTERED":
      logger.debug("Ignoring identity event without notification handler", {
        eventType: event.eventType,
        eventId: event.eventId,
      });
      break;
    default:
      throw new PermanentEventError("unsupported_route");
  }
}
