import { emailRepository } from "../repositories/email.repository";
import { logger } from "../../logger";
import { templateService } from "../templates/template.service";
import { emailProvider } from "../providers/email.provider.factory";
import type { Email } from "../../db/models/email.model";
import { EmailType } from "../../constants/emailConstants";
import {
  decryptOtp,
  OtpEncryptionError,
} from "../../utils/otp-encryption.util";

const BATCH_SIZE = 10;
const POLL_INTERVAL = 5000;

/**
 * OTP emails are queued with only the encrypted envelope. The OTP is
 * decrypted here, in memory, for rendering only: it is never written back to
 * the email record or logged. Anything that is not a valid envelope (including
 * legacy plaintext `payload.otp` rows) throws, so the email fails closed.
 */
function getTemplateVariables(email: Email): Record<string, any> {
  const payload = email.payload as Record<string, any>;

  if (email.type !== EmailType.OTP) {
    return payload;
  }

  const otp = decryptOtp(payload.encryptedOtp);

  if (!/^\d+$/.test(otp)) {
    throw new OtpEncryptionError("Decrypted OTP is invalid");
  }

  const { encryptedOtp, ...variables } = payload;

  return { ...variables, otp };
}

export async function processPendingEmails() {
  const emails = await emailRepository.findPendingEmails(BATCH_SIZE);

  for (const email of emails) {
    try {
      await emailRepository.markProcessing(email.id);

      logger.info("Processing email", {
        emailId: email.id,
        eventId: email.eventId,
        type: email.type,
        to: email.to,
      });

      const renderedEmail = await templateService.render(
        email.template,
        getTemplateVariables(email),
      );

      const response = await emailProvider.send({
        to: email.to,
        subject: renderedEmail.subject,
        html: renderedEmail.html,
        text: renderedEmail.text,
        // attachments: renderedEmail?.attachments,
      });

      await emailRepository.markSent(email.id, response.providerMessageId);

      logger.info("Email sent successfully", {
        emailId: email.id,
      });
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);

      logger.error("Failed to process email", {
        emailId: email.id,
        eventId: email.eventId,
        error: errorMessage,
      });

      await emailRepository.markFailed(email.id, errorMessage);
    }
  }
}
export function startEmailWorker() {
  setInterval(async () => {
    try {
      await processPendingEmails();
    } catch (error) {
      logger.error("Email worker failed", {
        error,
      });
    }
  }, POLL_INTERVAL);

  logger.info("Email worker started", {
    pollInterval: POLL_INTERVAL,
    batchSize: BATCH_SIZE,
  });
}
