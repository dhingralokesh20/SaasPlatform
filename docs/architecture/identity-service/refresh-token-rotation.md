# Refresh Token Rotation

## Purpose

Refresh-token rotation is intended to limit the reuse of previously issued refresh tokens while maintaining server-side control over authenticated sessions.

## Current Implementation

Refresh tokens are signed JWTs.

Their corresponding bcrypt hashes are stored in PostgreSQL session records.

## Refresh Flow

```mermaid
flowchart TD
    Request[Refresh Cookie] --> JWT[Verify Refresh JWT]
    JWT --> Lock[Lock Active Session FOR UPDATE]
    Lock --> Owner{User Matches Session?}
    Owner -->|No| Reject[Reject Request]
    Owner -->|Yes| Compare{Stored Hash Matches?}
    Compare -->|No| Revoke[Revoke Session]
    Revoke --> CommitRevocation[Commit Revocation]
    CommitRevocation --> Reject
    Compare -->|Yes| Rotate[Generate Token Pair]
    Rotate --> Update[Update Refresh Hash and Last Used Time]
    Update --> Commit[Commit Transaction]
    Commit --> Cookies[Return Cookies]
```

## Concurrency Control

Refresh requests lock the active session row within a PostgreSQL transaction.

Concurrent refresh requests for the same session must wait for the existing transaction to complete.

This prevents simultaneous database updates to the same refresh-token hash.

## Reuse Handling

When a correctly signed refresh token does not match the stored session hash, the service revokes the session.

The revocation is committed before the unauthorized response is raised.

This prevents the revocation from being rolled back when the request fails.

## Security Boundaries

Database locking and revocation handling address important refresh-token race conditions.

However, single-use token guarantees also depend on generating distinct refresh tokens and safely comparing their complete values.

## Current Limitations

- Refresh JWT generation does not include an independent per-issuance identifier.
- Raw refresh-token bcrypt hashing requires review of full-token comparison behavior.
- Concurrent browser refresh requests can trigger session revocation when one request uses a previously rotated token.
- Refresh-token rotation updates the stored hash and last-used time, not the database-session expiration.
- Session, JWT and cookie expiration settings require alignment.

## Future Improvements

- Guarantee distinct refresh-token issuance.
- Review refresh-token digest and comparison strategy.
- Coordinate frontend refresh requests through a single-flight mechanism.
- Add integration tests for concurrent refresh and replay scenarios.
- Align session expiration policies.