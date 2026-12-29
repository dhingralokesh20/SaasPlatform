# ADR-007: Transactional Refresh Token Rotation and Replay Detection

## Status

Accepted

## Context

WorkSphere uses short-lived access tokens and longer-lived refresh tokens to maintain authenticated sessions without requiring users to log in repeatedly.

A refresh token is a bearer credential. If compromised, it can potentially be used to obtain new access tokens until it expires or is revoked.

Reusing the same refresh token throughout a session's lifetime increases the window in which a stolen token remains useful.

Refresh token rotation reduces this exposure by replacing the previous refresh token whenever a refresh succeeds.

However, rotation introduces additional requirements:

- Preventing concurrent requests from successfully rotating the same token.
- Persisting rotation without losing consistency when a transaction fails.
- Detecting reuse of an invalidated refresh token.
- Ensuring the token belongs to the session and user identified in its claims.
- Supporting explicit session revocation.

## Decision

WorkSphere uses **single-current-token rotation backed by PostgreSQL sessions**.

Each session stores the hash of its currently valid refresh token. The plaintext refresh token is returned to the client but is not persisted in the session table.

On each successful refresh:

1. Verify the refresh token's JWT signature and expiration.
2. Start a PostgreSQL transaction.
3. Retrieve the active session using `SELECT ... FOR UPDATE`.
4. Confirm that the session belongs to the user identified by the token.
5. Compare the supplied refresh token against the stored hash.
6. Generate a new access token and refresh token.
7. Hash the new refresh token and replace the stored hash.
8. Commit the transaction.
9. Return the newly generated tokens.

The row lock is held until the transaction completes, serializing refresh attempts against the same session.

## Alternatives Considered

### 1. Reusable refresh tokens without rotation

**Rejected.**

A stolen refresh token could remain usable until its expiration or explicit revocation.

This approach is simpler but provides no invalidation of previously used tokens after a successful refresh.

### 2. Stateless JWT refresh tokens

**Rejected.**

JWT signature and expiration validation alone cannot determine whether a refresh token has already been rotated or its session revoked.

Immediate revocation would require additional server-side state.

### 3. Redis-backed refresh token state

**Not selected.**

Redis could provide fast token lookup and atomic operations, but WorkSphere already persists session lifecycle state in PostgreSQL.

Using PostgreSQL keeps rotation and session revocation within the same transactional data store.

### 4. PostgreSQL-backed rotation with row-level locking

**Selected.**

This provides transactional updates and serializes competing refresh operations against the same session.

The trade-off is database access and lock contention during refresh.

## Replay Detection and Revocation

If a refresh token passes JWT verification but does not match the hash stored for its active session, the service treats it as a potential reuse attempt.

The implementation:

1. Marks the session revoked.
2. Commits the revocation.
3. Rejects the refresh request.

The revocation must be committed before raising the authentication error; otherwise, rolling back the transaction would undo the security action.

This is **session-level replay response**, not refresh-token family tracking.

The implementation does not identify whether the request came from an attacker or a legitimate client using an outdated token.

Consequently, two nearly simultaneous refresh requests using the same token can result in the first succeeding and the second revoking that session.

## Concurrency Control

PostgreSQL row-level locking prevents two requests from concurrently validating and replacing the stored hash for the same session.

The second request waits for the first transaction to finish before evaluating the updated session state.

This protects the database rotation operation against concurrent updates.

It does not guarantee that every legitimate concurrent client request succeeds.

Clients should coordinate refresh requests to avoid accidentally submitting the same token multiple times.

## Failure Handling

If token generation, hashing, database access, or rotation fails before commit, the transaction is rolled back.

The existing refresh token remains valid if the rotation was not committed.

A successful database commit followed by a lost HTTP response creates a different situation: the client may retain an invalidated token and trigger session revocation when retrying.

The current implementation does not provide a retry grace period or idempotent refresh response recovery.

## Consequences

### Benefits

- Previously used refresh tokens cannot continue refreshing an active session after rotation.
- Refresh token hashes are stored instead of plaintext credentials.
- PostgreSQL transactions protect session state updates.
- Row-level locking serializes concurrent refresh attempts.
- The design revokes the session when a rotated token is reused (see Current Limitations).
- Session ownership is checked against JWT claims.

### Trade-offs

- Each refresh requires database access and bcrypt verification/hashing.
- Concurrent refresh attempts can cause session revocation.
- Lost responses can leave clients holding invalidated tokens.
- Revocation is performed at session level rather than across a token family.
- The design depends on PostgreSQL availability.

## Current Limitations

1. Reuse detection is not yet reliable. The way refresh tokens are hashed and compared is being reworked (WS-021), so the revocation behaviour described above is the intended design, not a current guarantee.
2. Refresh JWT expiration is currently fixed at seven days, while database session expiration can vary with the remember-me setting. These lifetimes are not fully aligned.
3. Refresh token reuse detection applies only while the referenced session is still active and retrievable.
4. Session revocation does not automatically invalidate every previously issued access JWT at routes that validate JWTs without checking session state.
5. No token-family history or device-aware compromise detection is implemented.

## Future Considerations

- Align refresh JWT, session, and cookie expiration policies.
- Review client-side refresh deduplication and lost-response recovery.
- Define where immediate access-token revocation is required.
- Consider token-family tracking only if the security requirements justify the additional complexity.
- Add PostgreSQL-backed integration tests for concurrent refreshes, transaction rollback, and replay-triggered revocation.

## Implementation References

- `apps/identity-service/src/services/auth.service.ts`
- `apps/identity-service/src/repositories/session.repository.ts`
- `apps/identity-service/src/utils/jwt.ts`
- `apps/identity-service/src/utils/refresh-token.ts`