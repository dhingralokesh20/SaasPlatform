import crypto from "crypto";
import { describe, it, expect, vi } from "vitest";

vi.mock("../../config/env.config", async () => {
  const { randomBytes } = await import("crypto");

  return {
    envConfig: {
      OTP_DELIVERY_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    },
  };
});

import {
  decryptOtp,
  encryptOtp,
  EncryptedOtpEnvelope,
  OtpEncryptionError,
  parseOtpEncryptionKey,
} from "../otp-encryption.util";

/**
 * Cross-service contract vector, generated independently of this utility
 * (raw node:crypto, AAD "1:aes-256-gcm:1", fixed IV). The identical vector is
 * asserted in identity-service and notification-service, so both copies must
 * agree on envelope format and AAD construction.
 */
const CONTRACT_VECTOR = {
  key: "QkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkI=",
  plainOtp: "482913",
  envelope: {
    version: 1,
    algorithm: "aes-256-gcm",
    keyVersion: 1,
    iv: "AAECAwQFBgcICQoL",
    authTag: "rZGAMNvzSOUzJbr3biqgLg==",
    ciphertext: "Meaj5IAf",
  },
};

// Flips one bit of a Base64-encoded field without changing its length.
const flipFirstBit = (base64: string) => {
  const bytes = Buffer.from(base64, "base64");
  bytes[0] ^= 0x01;
  return bytes.toString("base64");
};

const randomBase64 = (bytes: number) =>
  crypto.randomBytes(bytes).toString("base64");

// Non-canonical encodings of `value` that Buffer.from would still decode.
const nonCanonicalVariants = (value: string): Array<[string, string]> => [
  ["missing padding", value.replace(/=+$/, "")],
  ["URL-safe alphabet", value.replace(/\+/g, "-").replace(/\//g, "_")],
  ["embedded whitespace", `${value.slice(0, 4)} ${value.slice(4)}`],
  ["trailing newline", `${value}\n`],
  ["invalid characters", `${value.slice(0, -4)}!!${value.slice(-4)}`],
];

describe("otp-encryption.util", () => {
  describe("encryptOtp / decryptOtp", () => {
    it("round-trips an OTP with the configured key", () => {
      const envelope = encryptOtp("482913");

      expect(decryptOtp(envelope)).toBe("482913");
    });

    it("round-trips through JSON serialisation", () => {
      const envelope = JSON.parse(JSON.stringify(encryptOtp("000123")));

      expect(decryptOtp(envelope)).toBe("000123");
    });

    it("accepts a null-prototype envelope", () => {
      const envelope = Object.assign(Object.create(null), encryptOtp("482913"));

      expect(decryptOtp(envelope)).toBe("482913");
    });

    it("produces a versioned envelope with explicit metadata", () => {
      const envelope = encryptOtp("482913");

      expect(envelope).toEqual({
        version: 1,
        algorithm: "aes-256-gcm",
        keyVersion: 1,
        iv: expect.any(String),
        authTag: expect.any(String),
        ciphertext: expect.any(String),
      });
      expect(Buffer.from(envelope.iv, "base64")).toHaveLength(12);
      expect(Buffer.from(envelope.authTag, "base64")).toHaveLength(16);
      expect(envelope.ciphertext).not.toContain("482913");
    });

    it("uses a fresh IV for every encryption of the same OTP", () => {
      const first = encryptOtp("482913");
      const second = encryptOtp("482913");

      expect(first.iv).not.toBe(second.iv);
      expect(first.ciphertext).not.toBe(second.ciphertext);
      expect(decryptOtp(first)).toBe("482913");
      expect(decryptOtp(second)).toBe("482913");
    });

    it("rejects an empty OTP", () => {
      expect(() => encryptOtp("")).toThrow(OtpEncryptionError);
    });

    it("accepts an OTP at the 64-byte limit and rejects one above it", () => {
      expect(decryptOtp(encryptOtp("1".repeat(64)))).toBe("1".repeat(64));
      expect(() => encryptOtp("1".repeat(65))).toThrow(OtpEncryptionError);
    });
  });

  describe("cross-service contract", () => {
    it("decrypts the shared known-answer vector", () => {
      const key = parseOtpEncryptionKey(CONTRACT_VECTOR.key);

      expect(decryptOtp(CONTRACT_VECTOR.envelope, key)).toBe(
        CONTRACT_VECTOR.plainOtp,
      );
    });

    it("produces envelopes the contract vector's key can decrypt", () => {
      const key = parseOtpEncryptionKey(CONTRACT_VECTOR.key);
      const envelope = encryptOtp(CONTRACT_VECTOR.plainOtp, key);

      expect(Object.keys(envelope).sort()).toEqual(
        Object.keys(CONTRACT_VECTOR.envelope).sort(),
      );
      expect(decryptOtp(envelope, key)).toBe(CONTRACT_VECTOR.plainOtp);
    });
  });

  describe("tamper detection", () => {
    const tamperCases: Array<[string, (e: EncryptedOtpEnvelope) => void]> = [
      ["ciphertext", (e) => (e.ciphertext = flipFirstBit(e.ciphertext))],
      ["auth tag", (e) => (e.authTag = flipFirstBit(e.authTag))],
      ["iv", (e) => (e.iv = flipFirstBit(e.iv))],
    ];

    it.each(tamperCases)("rejects a tampered %s", (_, tamper) => {
      const envelope = encryptOtp("482913");
      tamper(envelope);

      expect(() => decryptOtp(envelope)).toThrow(
        new OtpEncryptionError("Failed to decrypt OTP"),
      );
    });

    it("rejects a truncated auth tag", () => {
      const envelope = encryptOtp("482913");
      envelope.authTag = Buffer.from(envelope.authTag, "base64")
        .subarray(0, 4)
        .toString("base64");

      expect(() => decryptOtp(envelope)).toThrow(OtpEncryptionError);
    });
  });

  describe("keys", () => {
    it("rejects decryption with the wrong key", () => {
      const envelope = encryptOtp("482913");
      const wrongKey = crypto.randomBytes(32);

      expect(() => decryptOtp(envelope, wrongKey)).toThrow(
        new OtpEncryptionError("Failed to decrypt OTP"),
      );
    });

    it("parses a valid 32-byte Base64 key", () => {
      const key = crypto.randomBytes(32);

      expect(parseOtpEncryptionKey(key.toString("base64")).equals(key)).toBe(
        true,
      );
    });

    it.each([16, 31, 33, 64])(
      "rejects a key that decodes to %i bytes",
      (length) => {
        expect(() => parseOtpEncryptionKey(randomBase64(length))).toThrow(
          OtpEncryptionError,
        );
      },
    );

    it("rejects an empty or non-string key", () => {
      expect(() => parseOtpEncryptionKey("")).toThrow(OtpEncryptionError);
      expect(() =>
        parseOtpEncryptionKey(undefined as unknown as string),
      ).toThrow(OtpEncryptionError);
    });

    // 0xff bytes encode to "/" characters, so the URL-safe variant differs.
    const keyWithSlashes = Buffer.alloc(32, 0xff).toString("base64");

    it.each(nonCanonicalVariants(keyWithSlashes))(
      "rejects a non-canonical key (%s)",
      (_, variant) => {
        expect(() => parseOtpEncryptionKey(variant)).toThrow(
          OtpEncryptionError,
        );
      },
    );

    it("rejects a key with non-zero padding bits", () => {
      // "QkI=" and "QkJ=" both decode to 0x42 0x42; only "QkI=" is canonical.
      const nonCanonical = CONTRACT_VECTOR.key.replace(/I=$/, "J=");

      expect(Buffer.from(nonCanonical, "base64")).toEqual(
        Buffer.from(CONTRACT_VECTOR.key, "base64"),
      );
      expect(() => parseOtpEncryptionKey(nonCanonical)).toThrow(
        OtpEncryptionError,
      );
    });

    it("rejects an explicitly passed key of the wrong length", () => {
      const envelope = encryptOtp("482913");
      const shortKey = crypto.randomBytes(16);

      expect(() => encryptOtp("482913", shortKey)).toThrow(OtpEncryptionError);
      expect(() => decryptOtp(envelope, shortKey)).toThrow(OtpEncryptionError);
    });
  });

  describe("envelope validation", () => {
    it.each([
      ["null", null],
      ["undefined", undefined],
      ["a string", "string"],
      ["a number", 42],
      ["an array", []],
      ["an array of envelope values", Object.values(CONTRACT_VECTOR.envelope)],
      ["a Map", new Map(Object.entries(CONTRACT_VECTOR.envelope))],
      ["a Date", new Date()],
    ])("rejects %s as an envelope", (_, envelope) => {
      expect(() => decryptOtp(envelope)).toThrow(
        new OtpEncryptionError("Invalid OTP envelope"),
      );
    });

    it("rejects a class instance carrying envelope fields", () => {
      class FakeEnvelope {}
      const envelope = Object.assign(new FakeEnvelope(), encryptOtp("482913"));

      expect(() => decryptOtp(envelope)).toThrow(
        new OtpEncryptionError("Invalid OTP envelope"),
      );
    });

    it("rejects an envelope with an unexpected extra field", () => {
      const envelope = { ...encryptOtp("482913"), extra: "x" };

      expect(() => decryptOtp(envelope)).toThrow(OtpEncryptionError);
    });

    it.each([
      "version",
      "algorithm",
      "keyVersion",
      "iv",
      "authTag",
      "ciphertext",
    ] as const)("rejects an envelope missing %s", (field) => {
      const envelope: Partial<EncryptedOtpEnvelope> = encryptOtp("482913");
      delete envelope[field];

      expect(() => decryptOtp(envelope)).toThrow(OtpEncryptionError);
    });

    it.each([
      ["unsupported version", { version: 2 }],
      ["string version", { version: "1" }],
      ["unsupported algorithm", { algorithm: "aes-128-gcm" }],
      ["non-string algorithm", { algorithm: 1 }],
      ["unsupported key version", { keyVersion: 2 }],
      ["string key version", { keyVersion: "1" }],
      ["non-string iv", { iv: 123 }],
      ["non-string auth tag", { authTag: null }],
      ["non-string ciphertext", { ciphertext: ["Meaj5IAf"] }],
      ["empty ciphertext", { ciphertext: "" }],
      ["wrong IV length", { iv: randomBase64(16) }],
      ["wrong auth tag length", { authTag: randomBase64(12) }],
    ])("rejects an envelope with %s", (_, override) => {
      const envelope = { ...encryptOtp("482913"), ...override };

      expect(() => decryptOtp(envelope)).toThrow(OtpEncryptionError);
    });

    it("rejects an oversized ciphertext before decrypting", () => {
      const envelope = { ...encryptOtp("482913"), ciphertext: randomBase64(65) };

      expect(() => decryptOtp(envelope)).toThrow(
        new OtpEncryptionError("Invalid OTP envelope"),
      );
    });

    it("rejects a very large untrusted payload", () => {
      const envelope = {
        ...encryptOtp("482913"),
        ciphertext: "A".repeat(1024 * 1024),
      };

      expect(() => decryptOtp(envelope)).toThrow(
        new OtpEncryptionError("Invalid OTP envelope"),
      );
    });

    describe.each(["iv", "authTag", "ciphertext"] as const)(
      "non-canonical Base64 in %s",
      (field) => {
        const valid = CONTRACT_VECTOR.envelope[field];
        // Skip variants that don't apply (e.g. no padding or no "+"/"/" to
        // alter in the contract IV/ciphertext); the key tests cover those.
        const variants = nonCanonicalVariants(valid).filter(
          ([, variant]) => variant !== valid,
        );

        it.each(variants)("rejects %s", (_, variant) => {
          const key = parseOtpEncryptionKey(CONTRACT_VECTOR.key);
          const envelope = { ...CONTRACT_VECTOR.envelope, [field]: variant };

          expect(() => decryptOtp(envelope, key)).toThrow(
            new OtpEncryptionError("Invalid OTP envelope"),
          );
        });
      },
    );

    it("does not include envelope contents in error messages", () => {
      const envelope = { ...encryptOtp("482913"), ciphertext: "%%%%" };

      const error = (() => {
        try {
          decryptOtp(envelope);
        } catch (e) {
          return e as Error;
        }
      })();

      expect(error).toBeInstanceOf(OtpEncryptionError);
      expect(error!.message).not.toContain(envelope.iv);
      expect(error!.message).not.toContain(envelope.authTag);
      expect(error!.message).not.toContain("%%%%");
    });
  });
});
