# ADR-002: JWT Authentication with Database-Backed Sessions

**Status:** Accepted  
**Project:** WorkSphere  
**Decision:** Use short-lived JWT access tokens and PostgreSQL-backed refresh sessions, with server-side rotation and revocation.

## Context

WorkSphere needs authentication across services, session continuity, logout, optional MFA, and account recovery. Fully stateless JWT authentication makes immediate revocation difficult, while fully stateful sessions require a storage lookup for every authenticated request. We chose a hybrid approach to balance token verification cost and server-side session control.

## Decision

- **Access tokens:** Signed JWTs containing `userId`, `email`, and `sessionId`, expiring after 15 minutes. The access-token signing secret is distinct from the refresh-token secret.
- **Refresh tokens:** Signed JWTs containing session identity, with a configured seven-day JWT lifetime. Only a hash of the active refresh token is stored in the PostgreSQL session record.
- **Session records:** PostgreSQL tracks session ownership, expiration, revocation, and refresh-token hash. The session is the authority for refresh eligibility.
- **Refresh rotation:** The service verifies the presented refresh token and session ownership, locks the active session row in a transaction, compares the stored hash, and rotates the token. A mismatched token can trigger session revocation. See ADR-007 for concurrency and failure semantics.
- **Authentication middleware:** `AuthMiddleware` verifies the access JWT without a database session lookup. `SessionMiddleware` additionally checks that the PostgreSQL session is active and unrevoked. Routes select the applicable guarantee; not every authenticated route performs session lookup.
- **Login and MFA:** Successful authentication issues a session; when MFA is enabled, a challenge must complete before session issuance. The login state machine is documented in ADR-008.
- **Logout:** Current-session and all-session revocation are supported. Revocation immediately affects session-aware checks and refresh eligibility, but JWT-only checks may continue accepting an unexpired access token.
- **Token transport:** Authentication uses cookies; cookie settings and browser protections must be validated in implementation tests.
- **Password recovery:** A separate reset-token mechanism supports password reset, with reset notifications emitted through the outbox flow.

## Alternatives Considered

### Fully stateless JWTs

Efficient token verification and no central session lookup, but limited immediate revocation and control over stolen long-lived credentials. Rejected as the complete authentication strategy.

### Fully stateful opaque sessions

Centralized revocation and validation, but every authenticated request depends on session storage. Not selected as the general access-token strategy.

### Hybrid JWTs with database-backed sessions (selected)

Allows lightweight JWT verification on some routes and authoritative session checks where required. Adds database dependencies and more complex refresh and revocation semantics.

## Consequences and Trade-offs

- Access-token verification can remain lightweight on JWT-only routes.
- Refresh and session-aware requests depend on PostgreSQL availability.
- Refresh rotation provides concurrency protection through transaction-scoped row locking.
- Logout and revocation guarantees differ depending on the middleware protecting an endpoint; JWT-only endpoints cannot promise immediate access-token invalidation.
- Cookie-based authentication requires correct cookie attributes and CSRF threat modeling.
- The service must keep token expiration, cookie expiration, and session expiration consistent with its intended session policy.

## Architectural Boundaries

This ADR defines the overall authentication approach. Detailed storage, OTP, token rotation, and state-machine decisions belong in their dedicated ADRs. Implementation defects and remediation tasks are tracked in the WorkSphere Engineering Tracker, not in this decision record.

## Related ADRs

- [ADR-005: Session Storage](ADR-005-session-storage.md)
- [ADR-006: OTP Storage](ADR-006-otp-storage.md)
- [ADR-007: Refresh Token Rotation](ADR-007-refresh-token-rotation.md)
- [ADR-008: State Machines](ADR-008-state-machines.md)

## Outcome

WorkSphere adopts a hybrid model: short-lived JWT access tokens for authentication and PostgreSQL-backed refresh sessions for long-lived session control. Session-aware authorization and JWT-only verification have distinct revocation properties, which must be selected deliberately per route.
