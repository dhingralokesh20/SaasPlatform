# ADR-013: Use Authenticated Encryption for OTP Delivery

## Status

Accepted

## Context

WorkSphere separates authentication and notification responsibilities into independent services.

Identity Service generates and verifies OTPs, while Notification Service delivers OTP emails asynchronously through Kafka.

Hashing an OTP protects verification records but does not allow Notification Service to recover the original OTP for delivery.

Publishing plaintext OTPs introduces exposure across several persistence layers:

- PostgreSQL outbox records.
- Kafka messages.
- Notification email queue records.
- Potential backups and retained messages.

The system requires a mechanism that allows Notification Service to recover the OTP without storing it as plaintext throughout the delivery pipeline.

## Decision

Use separate cryptographic mechanisms for OTP verification and delivery.

- SHA-256 hashing for OTP verification.
- AES-256-GCM authenticated encryption for OTP delivery.
- A dedicated symmetric encryption key shared between Identity Service and Notification Service.
- Versioned encrypted envelopes as part of the event contract.

Plaintext OTPs are encrypted before being persisted in the transactional outbox and decrypted by the notification worker immediately before email rendering.

## Alternatives

### 1. Publish Plaintext OTPs

Include the original OTP directly in the event payload.

Advantages:

- Simple implementation.
- No encryption-key management.

Disadvantages:

- Sensitive authentication material remains readable in database records and Kafka messages.
- Compromised storage or backups may expose active OTPs.

### 2. Publish Hashed OTPs

Publish only the OTP hash.

Although suitable for comparison during verification, hashing is not reversible.

Notification Service cannot reconstruct the original OTP from its hash.

### 3. Synchronous Notification Delivery

Send the OTP directly from Identity Service or invoke Notification Service synchronously.

This can reduce intermediate persistence of OTP material but introduces tighter service coupling and makes authentication flows dependent on notification-service availability.

### 4. Symmetric Authenticated Encryption

Encrypt the OTP before persistence and decrypt it only when required for delivery.

Advantages:

- Protects persisted OTP delivery payloads.
- Supports asynchronous notification delivery.
- Detects unauthorized modification of encrypted data.
- Preserves independent service responsibilities.

Disadvantages:

- Requires shared secret management.
- Introduces key rotation and compatibility requirements.
- Both services become part of the cryptographic trust boundary.

This approach is selected.

## Implementation

### OTP Verification

Identity Service generates numeric OTPs using a cryptographically secure random-number generator.

The OTP is hashed using SHA-256.

The hash is stored in PostgreSQL and Redis according to ADR-006.

Verification hashes the submitted OTP and uses a timing-safe comparison.

### OTP Encryption

The delivery mechanism uses AES-256-GCM with:

- A 256-bit symmetric key.
- A randomly generated 96-bit initialization vector.
- A 128-bit authentication tag.
- Additional authenticated data (AAD).

A fresh initialization vector is generated for every encryption operation.

GCM provides confidentiality and authentication of the encrypted content.

### Encrypted Envelope

The encrypted delivery payload contains:

- `version`
- `algorithm`
- `keyVersion`
- `iv`
- `authTag`
- `ciphertext`

Binary fields are encoded in Base64 for transport through JSON-based events.

The envelope header is authenticated through AAD constructed from the version, algorithm and key version.

Base64 encoding is used for serialization, not encryption.

### Delivery Flow

1. Identity Service generates the OTP.
2. The OTP is hashed for verification.
3. The original OTP is encrypted for delivery.
4. The OTP record and encrypted outbox event are persisted within the same PostgreSQL transaction.
5. The outbox worker publishes the encrypted event to Kafka.
6. Notification Service validates the event and persists the encrypted envelope in the email queue.
7. The email worker decrypts the OTP in memory.
8. The OTP is used to render and send the email without being written back to the database.

### Envelope Validation

Before decryption, the receiving service validates:

- Supported envelope version.
- Supported encryption algorithm.
- Supported encryption key version.
- Expected envelope fields.
- Canonical Base64 encoding.
- Initialization-vector and authentication-tag lengths.
- Maximum ciphertext size.

Malformed envelopes and failed authentication are rejected.

Legacy email records containing only plaintext OTP payloads are not supported by the new worker.

### Key Management

Both services receive the encryption key through the `OTP_DELIVERY_ENCRYPTION_KEY` environment variable.

The configured key must decode to exactly 32 bytes.

Invalid key configuration causes initialization to fail.

The current implementation supports one encryption key with key version 1.

Although the envelope contains key-version metadata, simultaneous decryption using multiple historical keys is not yet supported.

## Security Boundaries

The encryption mechanism protects OTP delivery payloads from being read directly from intermediate storage without the encryption key.

It does not protect against:

- Compromise of either service or its encryption key.
- Exposure within the receiving email provider or recipient mailbox.
- Offline enumeration of low-entropy OTP verification hashes.
- Replay of otherwise valid encrypted messages.

The authenticated header does not bind ciphertext to the recipient email or originating event identifier.

These security concerns require separate controls.

## Consequences

### Benefits

- OTPs are not persisted as plaintext in newly generated delivery payloads.
- Authentication and notification responsibilities remain separated.
- Tampered ciphertext is rejected.
- Event contracts can support future cryptographic versioning.
- Invalid encryption configuration is detected early.

### Trade-offs

- Both services must securely receive compatible encryption keys.
- Key disclosure affects encrypted OTP payloads accessible to the holder.
- Key rotation requires coordination between services.
- Encryption and decryption introduce additional implementation complexity.
- Compatibility must be maintained across asynchronous messages.

## Current Limitations

- Only one active encryption key is supported.
- Rotating the key while old envelopes remain pending can make them undecryptable.
- Encryption utilities are duplicated across services.
- OTP verification uses unkeyed SHA-256, which remains vulnerable to offline enumeration because numeric OTPs have limited entropy.
- Identity Service still prints plaintext OTPs when running in development mode.

## Future Improvements

- Introduce a versioned keyring for controlled key rotation.
- Consider keyed HMAC for OTP verification storage.
- Consolidate shared encryption logic and envelope definitions.
- Bind encrypted payloads to recipient and event context through authenticated metadata.
- Remove plaintext OTP logging.
- Define retention and cleanup policies for encrypted delivery records.
- Establish procedures for key compromise and emergency rotation.

## References

- ADR-006: Hybrid OTP Storage
- ADR-009: Transactional Outbox Pattern
- `apps/identity-service/src/utils/otp-encryption.util.ts`
- `apps/notification-service/src/utils/otp-encryption.util.ts`
- `apps/notification-service/src/email/worker/email.worker.ts`
- `packages/shared-contracts/src/events/auth/otp-requested.event.ts`