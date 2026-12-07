/**
 * AES-256-GCM encryption for OTPs in transit between identity-service
 * (encrypts) and notification-service (decrypts).
 *
 * This file is duplicated verbatim in both services. The envelope format and
 * AAD construction are a wire contract: any change must be made to both
 * copies at once, and incompatible changes need a new ENVELOPE_VERSION.
 *
 * Key rotation limitation: only a single key (keyVersion 1) is supported.
 * Changing OTP_DELIVERY_ENCRYPTION_KEY while envelopes encrypted with the old
 * key are still pending (e.g. unprocessed outbox rows or Kafka messages) will
 * make those envelopes undecryptable. Until a keyring keyed by keyVersion is
 * added, only rotate the key once all in-flight envelopes are drained.
 */
import crypto from "crypto";
import { envConfig } from "../config/env.config";

const ENVELOPE_VERSION = 1;
const ALGORITHM = "aes-256-gcm";
const CURRENT_KEY_VERSION = 1;

// The only header this version writes or accepts; also the AAD source.
const CURRENT_HEADER = {
  version: ENVELOPE_VERSION,
  algorithm: ALGORITHM,
  keyVersion: CURRENT_KEY_VERSION,
} as const;

const KEY_LENGTH_BYTES = 32;
const IV_LENGTH_BYTES = 12;
const AUTH_TAG_LENGTH_BYTES = 16;
// OTPs are a handful of digits; GCM ciphertext is the same length as the
// plaintext, so this also bounds untrusted ciphertext before decoding it.
const MAX_OTP_LENGTH_BYTES = 64;

const ENVELOPE_FIELDS = [
  "version",
  "algorithm",
  "keyVersion",
  "iv",
  "authTag",
  "ciphertext",
] as const;

const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

export interface EncryptedOtpEnvelope {
  version: typeof ENVELOPE_VERSION;
  algorithm: typeof ALGORITHM;
  keyVersion: number;
  iv: string;
  authTag: string;
  ciphertext: string;
}

// Messages are deliberately generic: never include keys, OTPs or envelope contents.
export class OtpEncryptionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OtpEncryptionError";
  }
}

const base64EncodedLength = (byteLength: number) =>
  Math.ceil(byteLength / 3) * 4;

/**
 * Decodes canonical, padded, standard-alphabet Base64 only. Buffer.from
 * silently skips invalid characters and accepts URL-safe, unpadded or
 * non-zero-padding-bit input, so the result is re-encoded and compared.
 * Returns null instead of throwing so callers choose the error message.
 */
const decodeCanonicalBase64 = (value: string, maxDecodedBytes: number) => {
  // Cheap length bound before running the regex or allocating a buffer.
  if (
    value.length === 0 ||
    value.length > base64EncodedLength(maxDecodedBytes) ||
    !BASE64_PATTERN.test(value)
  ) {
    return null;
  }

  const decoded = Buffer.from(value, "base64");

  // The string bound can admit up to 2 extra bytes, so recheck exactly.
  if (
    decoded.length > maxDecodedBytes ||
    decoded.toString("base64") !== value
  ) {
    return null;
  }

  return decoded;
};

const assertKeyLength = (key: Buffer) => {
  if (key.length !== KEY_LENGTH_BYTES) {
    throw new OtpEncryptionError(
      `OTP encryption key must be ${KEY_LENGTH_BYTES} bytes`,
    );
  }
};

export const parseOtpEncryptionKey = (base64Key: string): Buffer => {
  const key =
    typeof base64Key === "string"
      ? decodeCanonicalBase64(base64Key, KEY_LENGTH_BYTES)
      : null;

  if (!key) {
    throw new OtpEncryptionError(
      "OTP_DELIVERY_ENCRYPTION_KEY must be canonical Base64",
    );
  }
  assertKeyLength(key);

  return key;
};

// Fails fast at startup if the configured key is malformed.
const otpEncryptionKey = parseOtpEncryptionKey(
  envConfig.OTP_DELIVERY_ENCRYPTION_KEY,
);

// Binds the envelope header to the ciphertext so it cannot be altered.
// Wire contract, e.g. "1:aes-256-gcm:1" — must match in both services.
const buildAad = (
  envelope: Pick<EncryptedOtpEnvelope, "version" | "algorithm" | "keyVersion">,
) =>
  Buffer.from(
    `${envelope.version}:${envelope.algorithm}:${envelope.keyVersion}`,
    "utf8",
  );

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  const prototype = Object.getPrototypeOf(value);

  return prototype === Object.prototype || prototype === null;
};

const decodeEnvelopeField = (
  value: unknown,
  { exactBytes, maxBytes }: { exactBytes?: number; maxBytes: number },
) => {
  const decoded =
    typeof value === "string" ? decodeCanonicalBase64(value, maxBytes) : null;

  if (!decoded || (exactBytes !== undefined && decoded.length !== exactBytes)) {
    throw new OtpEncryptionError("Invalid OTP envelope");
  }

  return decoded;
};

const parseEnvelope = (envelope: unknown) => {
  if (!isPlainObject(envelope)) {
    throw new OtpEncryptionError("Invalid OTP envelope");
  }

  const keys = Object.keys(envelope);
  if (
    keys.length !== ENVELOPE_FIELDS.length ||
    !ENVELOPE_FIELDS.every((field) => keys.includes(field))
  ) {
    throw new OtpEncryptionError("Invalid OTP envelope");
  }

  const { version, algorithm, keyVersion, iv, authTag, ciphertext } = envelope;

  if (version !== ENVELOPE_VERSION) {
    throw new OtpEncryptionError("Unsupported OTP envelope version");
  }

  if (algorithm !== ALGORITHM) {
    throw new OtpEncryptionError("Unsupported OTP envelope algorithm");
  }

  if (keyVersion !== CURRENT_KEY_VERSION) {
    throw new OtpEncryptionError("Unsupported OTP encryption key version");
  }

  // Header fields are now known to equal CURRENT_HEADER.
  return {
    iv: decodeEnvelopeField(iv, {
      exactBytes: IV_LENGTH_BYTES,
      maxBytes: IV_LENGTH_BYTES,
    }),
    authTag: decodeEnvelopeField(authTag, {
      exactBytes: AUTH_TAG_LENGTH_BYTES,
      maxBytes: AUTH_TAG_LENGTH_BYTES,
    }),
    ciphertext: decodeEnvelopeField(ciphertext, {
      maxBytes: MAX_OTP_LENGTH_BYTES,
    }),
  };
};

export const encryptOtp = (
  plainOtp: string,
  key: Buffer = otpEncryptionKey,
): EncryptedOtpEnvelope => {
  if (
    typeof plainOtp !== "string" ||
    plainOtp.length === 0 ||
    Buffer.byteLength(plainOtp, "utf8") > MAX_OTP_LENGTH_BYTES
  ) {
    throw new OtpEncryptionError(
      `OTP to encrypt must be a non-empty string of at most ${MAX_OTP_LENGTH_BYTES} bytes`,
    );
  }
  assertKeyLength(key);

  const iv = crypto.randomBytes(IV_LENGTH_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH_BYTES,
  });
  cipher.setAAD(buildAad(CURRENT_HEADER));

  const ciphertext = Buffer.concat([
    cipher.update(plainOtp, "utf8"),
    cipher.final(),
  ]);

  return {
    ...CURRENT_HEADER,
    iv: iv.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
    ciphertext: ciphertext.toString("base64"),
  };
};

// Accepts `unknown` because envelopes arrive as untrusted JSON (e.g. from Kafka).
export const decryptOtp = (
  envelope: unknown,
  key: Buffer = otpEncryptionKey,
): string => {
  assertKeyLength(key);
  const { iv, authTag, ciphertext } = parseEnvelope(envelope);

  try {
    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv, {
      authTagLength: AUTH_TAG_LENGTH_BYTES,
    });
    decipher.setAAD(buildAad(CURRENT_HEADER));
    decipher.setAuthTag(authTag);

    return Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    // Wrong key or tampered envelope; don't leak which.
    throw new OtpEncryptionError("Failed to decrypt OTP");
  }
};
