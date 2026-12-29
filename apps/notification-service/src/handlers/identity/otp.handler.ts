import { emailService } from "../../email/services/email.service";
import { logger } from "../../logger";

export async function handleOtpRequested(event: any) {
  logger.info("Processing OTP request", {
    eventId: event.eventId,
    email: event.payload.email,
  });

  const encryptedOtp = event.payload.encryptedOtp;

  // No plaintext fallback: legacy events carrying payload.otp are skipped, not
  // queued. Skipping (rather than throwing) avoids blocking the partition.
  // The envelope is only decrypted by the email worker.
  if (typeof encryptedOtp !== "object" || encryptedOtp === null) {
    logger.warn("Skipping OTP request without encrypted OTP", {
      eventId: event.eventId,
    });
    return;
  }

  await emailService.sendOtpEmail({
    eventId: event.eventId,
    email: event.payload.email,
    encryptedOtp,
    year: event.payload.year,
  });
}
