import { describe, it, expect, expectTypeOf } from "vitest";
// Resolved through the package entry point, exactly as services import it.
import {
  AggregateTypes,
  EventTypes,
  type EncryptedOtpEnvelope,
  type OtpRequestedEvent,
  type OtpRequestedPayload,
} from "@worksphere/shared-contracts";
// Type-only, so the utility (and its env key) is never loaded at runtime.
import type { EncryptedOtpEnvelope as UtilEncryptedOtpEnvelope } from "../../utils/otp-encryption.util";

// expectTypeOf assertions are enforced by `tsc --noEmit` (spec files are in src).
describe("OTP_REQUESTED shared contract", () => {
  it("is exported from the package entry point", () => {
    expectTypeOf<OtpRequestedEvent["payload"]>().toEqualTypeOf<OtpRequestedPayload>();
    expectTypeOf<OtpRequestedPayload>().toEqualTypeOf<{
      email: string;
      encryptedOtp: EncryptedOtpEnvelope;
      year: string;
    }>();
    expect(EventTypes.OTP_REQUESTED).toBe("OTP_REQUESTED");
  });

  it("declares the event and aggregate types identity-service emits", () => {
    expectTypeOf<OtpRequestedEvent["eventType"]>().toEqualTypeOf<
      typeof EventTypes.OTP_REQUESTED
    >();
    expectTypeOf<OtpRequestedEvent["aggregateType"]>().toEqualTypeOf<
      typeof AggregateTypes.USER
    >();
    expect(AggregateTypes.USER).toBe("USER");
  });

  it("matches the envelope produced by the encryption utility", () => {
    expectTypeOf<EncryptedOtpEnvelope>().toEqualTypeOf<UtilEncryptedOtpEnvelope>();
  });
});
