# ADR-005: PostgreSQL-Backed Session Storage

**Status:** Accepted  
**Project:** WorkSphere  
**Decision:** Store authentication sessions in PostgreSQL, using database-backed session state to support refresh-token rotation, expiration, and revocation.

## Context

WorkSphere uses JWT-based authentication with server-managed sessions.

Although access tokens can be verified cryptographically, authentication also requires persistent state to support:

- Refresh-token rotation.
- Current-session logout.
- Logout across all devices.
- Session expiration and revocation.
- Tracking individual authenticated sessions.
- Concurrent refresh-token operations.

A purely stateless JWT approach cannot directly invalidate an already-issued token before its expiration without introducing additional server-side checks.

We therefore needed a session store that supports reliable state changes, concurrent operations, and integration with the existing authentication architecture.

The primary options considered were PostgreSQL, Redis, and a combination of both.

## Decision

WorkSphere stores authentication sessions in **PostgreSQL**.

Each session is represented by a persistent record associated with a user.

The Identity Service manages session creation, lookup, rotation, revocation, and cleanup through its session repository.

Redis is not used as the authoritative authentication-session store.

### 1. Session Data Model

The implemented session model contains:

| Field | Purpose |
|---|---|
| `id` | Unique session identifier (UUID) |
| `userId` | Associated user |
| `refreshTokenHash` | Hash of the currently valid refresh token |
| `expiresAt` | Session expiration timestamp |
| `lastUsedAt` | Timestamp of recorded session activity |
| `userAgent` | Optional client metadata |
| `ipAddress` | Optional client metadata |
| `isRevoked` | Whether the session has been revoked |
| `revokedAt` | Revocation timestamp |
| `createdAt` | Record creation timestamp |
| `updatedAt` | Record modification timestamp |

The session model uses a foreign-key relationship to the user record.

Indexes are defined for `userId`, `expiresAt`, and `isRevoked`.

The refresh token itself is not stored in plaintext. Instead, the session stores a bcrypt hash of the current refresh token.

### 2. Active Session Validation

A session is considered active when:

- A session record exists for the supplied identifier.
- `isRevoked` is `false`.
- `expiresAt` is later than the current time.

The repository provides an active-session lookup using these conditions.

WorkSphere has two relevant authentication-validation paths:

**JWT-only validation**

`AuthMiddleware` verifies the access token and extracts the authenticated user information without querying the session database.

**Session-aware validation**

`SessionMiddleware` verifies the access token and additionally looks up the associated active session in PostgreSQL.

These paths provide different revocation guarantees.

A valid access JWT does not, by itself, prove that its database session is still active.

The choice of middleware therefore determines whether the current session state is checked for a protected request.

### 3. Session Creation and Expiration

A session is created as part of successful authentication.

The session record stores an expiration timestamp and the hash of the issued refresh token.

Session expiration is enforced during active-session lookups.

An expired session is treated as inactive even if its database record has not yet been deleted.

Session expiration and JWT expiration are separate mechanisms:

- The JWT expiration limits the lifetime of a signed token.
- The database expiration limits the lifetime of the associated session.

Both must be valid for operations that require an active session and a valid token.

### 4. Refresh-Token Rotation

Refresh-token rotation updates the existing session record with the hash of a newly issued refresh token.

PostgreSQL transactions and row-level locking are used to coordinate concurrent refresh attempts against the same session.

The session repository provides a lookup that locks the selected row for the duration of the transaction.

Conceptually:

```text
Refresh request
      |
      v
Verify refresh JWT
      |
      v
Begin database transaction
      |
      v
Find active session
with row-level lock
      |
      v
Compare presented token
with stored token hash
      |
      v
Generate replacement tokens
      |
      v
Update refresh-token hash
      |
      v
Commit transaction
```

This prevents concurrent refresh operations from independently updating the same session without coordination.

The detailed rotation algorithm, concurrency behavior, and failure scenarios are documented in ADR-007.

### 5. Session Revocation

PostgreSQL acts as the authoritative store for session revocation.

Revocation updates the session record by setting:

- `isRevoked = true`
- `revokedAt` to the revocation timestamp

The repository supports:

**Current-session revocation**

Revokes a session by its identifier.

**All-device revocation**

Revokes active sessions associated with a user.

Revoked sessions are excluded from active-session lookups.

However, revoking a database session does not automatically invalidate an already-issued access JWT on endpoints that perform JWT-only validation.

Those endpoints may continue accepting the JWT until it expires.

### 6. Session Cleanup

The session repository supports two cleanup operations:

**Expired-session cleanup**

Deletes session records whose `expiresAt` timestamp is in the past.

**Revoked-session cleanup**

Deletes revoked session records whose `revokedAt` timestamp is older than 30 days.

These are repository capabilities.

Their presence does not, by itself, establish that a production cleanup scheduler is configured or running.

## Alternatives Considered

### 1. Redis as the Primary Session Store

**Advantages:**

- Low-latency in-memory access.
- Native key expiration using TTL.
- Suitable for high-frequency session lookups.
- Reduced database read pressure.

**Trade-offs:**

- Durability depends on Redis persistence and deployment configuration.
- Concurrent read-modify-write operations require appropriate atomicity controls.
- Session state becomes dependent on Redis availability.
- Strong transactional coordination with relational authentication data is less straightforward.

Redis was not selected as the primary session store because WorkSphere prioritizes transactional consistency and persistent session lifecycle management.

### 2. PostgreSQL as the Primary Session Store

**Advantages:**

- Durable relational persistence.
- Transaction support.
- Row-level locking for concurrent refresh operations.
- Consistent session and user relationships.
- Straightforward revocation and lifecycle queries.
- Reuse of the Identity Service's existing database infrastructure.

**Trade-offs:**

- Session-aware authentication requires database access.
- Database latency is generally higher than in-memory cache access.
- High request volume can increase database load.
- Expired and revoked records require retention and cleanup management.

**Selected.**

### 3. PostgreSQL with Redis Session Caching

**Advantages:**

- PostgreSQL can remain the source of truth.
- Redis can reduce repeated database reads.
- Potentially useful when session-aware request volume grows.

**Trade-offs:**

- Cache invalidation becomes security-sensitive.
- Revoked sessions must not remain valid because of stale cached data.
- Additional complexity is introduced around TTLs, cache failures, and consistency.

This option remains a possible future optimization, not the current design.

## Consequences

### Positive

- Authentication sessions have a persistent source of truth.
- Session expiration and revocation can be enforced through database lookups.
- Refresh-token rotation benefits from PostgreSQL transactions and row-level locks.
- Individual sessions can be managed independently.
- User-to-session relationships are maintained through relational constraints.
- Session metadata is available for operational investigation.

### Trade-offs

- PostgreSQL availability is required for session-aware authentication and refresh operations.
- Session-aware requests incur database lookup overhead.
- JWT-only and session-aware endpoints provide different revocation guarantees.
- Session storage introduces retention and cleanup responsibilities.
- The design must account for database contention during concurrent session operations.

## Security Considerations

### Hashed Refresh Tokens

The database stores a hash of the current refresh token rather than the token itself.

This reduces exposure of usable refresh credentials if session records are disclosed.

### Concurrent Refresh Protection

Row-level locking allows refresh operations for the same session to be serialized within a database transaction.

This is important because refresh-token rotation changes which token is considered valid.

### Revocation Enforcement

Session revocation is effective only when the relevant operation checks the authoritative session state.

Database revocation and cryptographic JWT verification are distinct security controls.

### Session Metadata

IP addresses and user-agent strings are optional metadata fields.

They can assist with session investigation, but should not be treated as reliable proof of a client's identity.

### Retention

Session records may contain security-relevant metadata.

Retention and deletion policies should balance operational investigation needs with data minimization.

## Future Considerations

If session lookups become a measurable performance bottleneck, Redis caching may be evaluated.

Any caching design must define:

- The authoritative source of session state.
- Cache expiration behavior.
- Revocation propagation.
- Handling of stale entries.
- Behavior when Redis is unavailable.
- Acceptable consistency guarantees.

Caching should be introduced only when supported by performance measurements and an explicit security model.

## Related Decisions

- ADR-002: JWT Authentication with Database-Backed Sessions
- ADR-006: OTP Storage
- ADR-007: Refresh Token Rotation
- ADR-008: State Machines

## Outcome

WorkSphere uses PostgreSQL as the authoritative authentication-session store.

This decision supports durable session state, server-managed revocation, and transactionally coordinated refresh-token rotation.

The architecture deliberately distinguishes between cryptographic access-token verification and database-backed session validation.

Redis-based caching remains an optional future optimization rather than a requirement of the current implementation.