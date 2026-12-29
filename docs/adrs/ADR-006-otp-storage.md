# ADR-006: Hybrid OTP Storage in Redis and PostgreSQL

## Status

Accepted (implementation limitations documented)

## Context

WorkSphere's Identity Service issues short-lived one-time passwords (OTPs) for authentication-related flows. Verification needs expiry, bounded attempts, resend controls, and a durable lifecycle record. Active verification data is ephemeral; audit and lifecycle state must outlive the Redis key.

We considered storing all OTP state in PostgreSQL, storing it only in Redis, or splitting active verification state from persistent lifecycle records.

## Decision

Use **Redis for active OTP verification state** and **PostgreSQL for OTP lifecycle records**.

- PostgreSQL stores the OTP record (including hash, type, email, status, expiry, attempts, verification timestamp, and metadata).
- Redis stores the active OTP hash under a key scoped by OTP type and email with a TTL, plus short-lived cooldown and failed-attempt keys.
- The plaintext OTP is not persisted as plaintext in either store. The notification outbox receives an encrypted OTP payload, created in the same PostgreSQL transaction as the OTP record.
- An OTP is valid for verification only when its Redis key exists **and** an ACTIVE PostgreSQL record can be found. A successful verification deletes the Redis OTP/attempt keys and marks the PostgreSQL record VERIFIED.
- OTP generation is initiated by the relevant identity workflow, rather than exposing an unrestricted generic OTP issuance endpoint.

## Why this approach

**Redis-only:** Provides TTL and fast temporary counters, but loses the durable lifecycle and investigation record that this service needs.

**PostgreSQL-only:** Could enforce expiry using `expiresAt` and transactional updates, and is a viable simpler alternative. However, it would place transient verification, cooldown, and attempt-counter traffic on the relational database and require explicit handling of expired active state.

**Hybrid (selected):** Keeps short-lived verification state and counters in Redis while retaining lifecycle history in PostgreSQL. The trade-off is coordination between two stores, not a claim of atomic consistency.

## Current implementation sequence

1. Apply OTP-generation rate limiting and generate a numeric OTP.
2. Hash the OTP for verification and encrypt the plaintext for the notification event.
3. In one PostgreSQL transaction, insert a PENDING OTP record and its encrypted `OTP_REQUESTED` outbox event.
4. Write the active OTP hash to Redis with a TTL. On Redis write failure, attempt to mark the row FAILED and reject activation.
5. Mark the PostgreSQL OTP ACTIVE, then write a Redis resend-cooldown key.
6. On verification, read the Redis key, find the ACTIVE PostgreSQL record, compare the supplied hash, and either increment the Redis attempt counter or delete temporary keys and mark the record VERIFIED.
7. Redis TTL handles expiration of temporary keys. A cleanup worker exists for stale PostgreSQL records, but its schedule is not started yet (WS-023).

## Consequences

### Benefits

- Redis provides automatic expiry and low-latency transient state operations.
- PostgreSQL retains lifecycle state beyond Redis expiry.
- The transactional outbox durably couples OTP record creation to notification-event creation.
- Verification requires both temporary state and an ACTIVE durable record.

### Costs and limitations

- **No distributed transaction:** The PostgreSQL and Redis writes are not atomic. For example, Redis activation may succeed but the subsequent database status update may fail, leaving mismatched state. Cooldown creation can also fail after activation. These cases require reconciliation and explicit failure handling.
- **Non-atomic consumption:** Current verification performs Redis read, hash comparison, deletion, and PostgreSQL status update in separate operations. Concurrent requests may both pass before consumption completes; single-use behavior is not yet guaranteed atomically.
- **Attempt-counter race:** Failed-attempt increments and lockout are separate from verification; concurrency can affect enforcement. The attempt key's TTL is reset after each failure rather than being fixed to the original OTP expiry.
- **Resend race:** Revoking an existing OTP and generating a replacement is not one atomic operation across stores; simultaneous requests need stronger serialization/idempotency.
- **Delivery timing:** The outbox event is committed before Redis activation. Consumers must not assume a committed event proves the OTP has become ACTIVE.
- **Operational dependency:** Verification depends on both Redis and PostgreSQL availability. Redis loss invalidates outstanding active OTPs even if their historical rows remain.

These are documented implementation gaps, not properties guaranteed by the current code.

## Follow-up work

- Make OTP consumption and attempt-limit enforcement concurrency-safe; ensure only one verification can succeed.
- Define activation/reconciliation behavior for failures between PostgreSQL, Redis, and outbox delivery.
- Review resend concurrency and cooldown atomicity.
- Add integration tests for simultaneous verification, partial failures, and Redis recovery.
- Keep architecture documentation aligned with the actual notification-outbox implementation.

## References

- `apps/identity-service/src/services/otp.service.ts`
- `apps/identity-service/src/repositories/otp.repository.ts`
- `docs/architecture/identity-service/otp-architecture.md`
