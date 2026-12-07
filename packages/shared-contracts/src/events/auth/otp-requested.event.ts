import { EventEnvelope } from "../base.event";

// AES-256-GCM envelope produced by identity-service's encryptOtp(); binary
// fields are Base64. Mirrors EncryptedOtpEnvelope in each service's
// otp-encryption.util.ts.
export interface EncryptedOtpEnvelope {
  version: 1;
  algorithm: "aes-256-gcm";
  keyVersion: number;
  iv: string;
  authTag: string;
  ciphertext: string;
}

export interface OtpRequestedPayload {
  email: string;
  encryptedOtp: EncryptedOtpEnvelope;
  year: string;
}

export type OtpRequestedEvent =
  EventEnvelope<OtpRequestedPayload> & {
    eventType: "OTP_REQUESTED";
    aggregateType: "USER";
  };
