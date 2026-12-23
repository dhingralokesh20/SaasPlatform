import { handleOtpRequested } from "../handlers/identity/otp.handler";
import { handlePasswordResetRequested } from "../handlers/identity/passwordReset.handler";
import type { ValidatedEvent } from "@worksphere/shared-contracts";
import { PermanentEventError } from "../consumers/eventMessage";

export async function handleIdentityEvent(event: ValidatedEvent) {
  switch (event.eventType) {
    case "PASSWORD_RESET_REQUESTED":
      await handlePasswordResetRequested(event);
      break;
    case "OTP_REQUESTED":
      await handleOtpRequested(event);
      break;
    default:
      throw new PermanentEventError("unsupported_route");
  }
}
