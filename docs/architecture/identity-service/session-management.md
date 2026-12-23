# Session Management

## Overview

WorkSphere maintains server-side session records in PostgreSQL to support session revocation, refresh-token rotation and multiple authenticated devices.

## Session Model

Each session contains:

- Session ID.
- User ID.
- Refresh-token hash.
- Expiration timestamp.
- Last-used timestamp.
- User-agent field.
- IP-address field.
- Revocation status and timestamp.

The user-agent and IP-address fields exist in the model but are not currently populated during standard session creation.

## Authentication Tokens

Access tokens contain the user identifier, email and session identifier.

Refresh tokens contain the user and session identifiers.

The current JWT utility configures:

- Access-token expiry: 15 minutes.
- Refresh-token expiry: 7 days.

Database-session and cookie lifetimes are configured separately.

Remember-me behavior requires further alignment across these expiration mechanisms.

## Session Lifecycle

```mermaid
flowchart TD
    Login --> Session[Create Session]
    Session --> Tokens[Issue Tokens]
    Tokens --> Requests[Authenticated Requests]
    Requests --> Refresh[Refresh Rotation]
    Refresh --> Requests
    Requests --> Logout[Revoke Session]
    Session --> Expiry[Session Expires]
    Logout --> Cleanup[Scheduled Cleanup]
    Expiry --> Cleanup
```

## Validation

SessionMiddleware validates the access token and checks that the referenced session is active and unexpired.

AuthMiddleware performs JWT validation without querying the session table.

Consequently, session revocation is not immediately enforced on every JWT-protected route.

## Revocation

Supported operations include:

- Logout from the current session.
- Logout from all active sessions.
- Session revocation following refresh-token hash mismatch.
- Session revocation during password reset.

## Cleanup

Session cleanup removes expired sessions.

Revoked sessions are eligible for deletion after the configured 30-day retention period.

## Current Limitations

- Immediate revocation is not consistently applied across all protected routes.
- Remember-me expiration settings require alignment.
- Device metadata is not currently populated.
- Session creation and related authentication challenges require stronger cross-store failure handling.

See the relevant [ADRs](../../adrs/) for architectural decisions and trade-offs.