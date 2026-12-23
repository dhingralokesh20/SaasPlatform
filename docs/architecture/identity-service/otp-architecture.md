# OTP Architecture

## Overview

WorkSphere uses a hybrid OTP architecture combining temporary Redis verification state, persistent PostgreSQL lifecycle records and encrypted asynchronous notification delivery.

The currently integrated OTP use case is login MFA.

Other OTP types exist in the domain model but do not imply completed workflows.

## Configuration

| Setting | Value |
|---|---|
| OTP length | 6 digits |
| Validity period | 5 minutes |
| Maximum verification attempts | 5 |
| Resend cooldown | 30 seconds |

## Storage Responsibilities

| Component | Responsibility |
|---|---|
| Redis | Active OTP hashes, attempt counters and cooldown keys |
| PostgreSQL | OTP lifecycle records and verification metadata |
| Outbox | Encrypted OTP notification intent |
| Kafka | Asynchronous event transport |
| Notification database | Encrypted email payload |

## Generation Flow

```mermaid
flowchart TD
    Request --> RateLimit[Rate Limit Check]
    RateLimit --> Generate[Generate OTP]
    Generate --> Hash[Hash for Verification]
    Generate --> Encrypt[Encrypt for Delivery]
    Hash --> Transaction[PostgreSQL Transaction]
    Encrypt --> Transaction
    Transaction --> OTP[(PENDING OTP)]
    Transaction --> Outbox[(Encrypted Event)]
    OTP --> Redis[Activate Redis State]
    Redis --> Active[Mark OTP ACTIVE]
```

OTP generation creates a PENDING record and encrypted notification outbox event within one database transaction.

Redis activation and database status updates occur after the transaction commits.

## Lifecycle States

- PENDING
- ACTIVE
- VERIFIED
- FAILED
- EXPIRED
- REVOKED
- LOCKED

## Verification

Verification requires both active Redis state and an ACTIVE PostgreSQL OTP record.

The submitted OTP is hashed and compared against the stored verification hash.

Failed attempts update the Redis attempt counter.

Successful verification deletes temporary verification state and updates the durable lifecycle record.

## Resend

The resend flow checks cooldown state, revokes the previous active OTP, removes its Redis state and generates a replacement.

## Secure Delivery

OTP delivery uses an AES-256-GCM encrypted envelope.

Notification Service persists the encrypted envelope and decrypts it in memory before email rendering.

The development environment still contains a plaintext OTP logging statement.

## Current Limitations

- OTP verification and consumption are not atomic.
- Concurrent attempts can bypass intended single-use behavior.
- Redis and PostgreSQL activation are not atomic.
- Notification delivery may begin before OTP activation completes.
- Resend operations require stronger concurrency controls.
- Unkeyed OTP hashes require review against offline enumeration.
- Encryption-key rotation supports only one configured key.

## Related Documentation

- [Authentication Architecture](authentication.md)
- [Rate Limiting](../rate-limiting.md)
- [Transactional Outbox](../outbox-pattern.md)
- [Shared Contracts](../shared-contracts.md)
- [Architecture Decision Records](../../adrs/)