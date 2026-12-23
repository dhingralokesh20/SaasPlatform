# Authentication Architecture

## Overview

Identity Service owns platform-user authentication, session management, MFA and password recovery.

The authentication implementation combines JWT-based tokens with persistent PostgreSQL session records and temporary Redis authentication state.

## Authentication Components

| Component | Responsibility |
|---|---|
| AuthService | Authentication workflows |
| SessionRepository | Persistent session management |
| LoginStateMachine | Login-state transition validation |
| LoginChallengeService | Temporary MFA challenges |
| OtpService | OTP generation and verification |
| RateLimiterService | Authentication abuse prevention |
| Outbox Worker | Asynchronous authentication notification events |

## Registration

Registration validates account information, hashes the password, creates a platform-user record and establishes an authenticated session.

User and session creation are coordinated through a database transaction.

Access and refresh tokens are returned through cookies.

## Login

The login workflow:

1. Checks authentication rate limits.
2. Retrieves the account.
3. Verifies the password.
4. Determines whether MFA is required.
5. Completes authentication or creates an MFA challenge.

When MFA is disabled, session creation occurs immediately after successful credential validation.

When MFA is enabled, tokens are issued only after OTP verification succeeds.

## MFA

Login challenges are stored in Redis with a five-minute TTL.

The challenge associates a user, current login state and remember-me preference with a challenge identifier.

OTP delivery occurs asynchronously through the transactional outbox and Notification Service.

Successful verification completes authentication and removes the challenge.

Atomic single-use enforcement across OTP verification, session creation and challenge consumption remains a known implementation gap.

## Session Management

PostgreSQL stores session records and refresh-token hashes.

Refresh requests validate and lock the relevant session before rotating the token pair.

Sessions can be revoked individually or for all devices.

Session-aware endpoints check the database for active session state.

JWT-only endpoints do not provide the same immediate revocation guarantees.

## Token Transport

Tokens are transmitted through browser cookies.

Cookies are set with HttpOnly and SameSite=Strict, and with Secure in production.

Tests that check these attributes on real responses are still to be added.

## Password Recovery

The forgot-password workflow generates a reset token.

The token hash and notification outbox event are stored in the same database transaction.

The reset token has a database-backed expiration time.

Notification Service delivers the reset link asynchronously.

Successful password reset replaces the password hash and revokes existing sessions.

Currently, password replacement and session revocation are separate database operations.

## Related Documentation

- [Session Management](session-management.md)
- [Refresh Token Rotation](refresh-token-rotation.md)
- [OTP Architecture](otp-architecture.md)
- [State Machines](state-machines.md)
- [Rate Limiting](../rate-limiting.md)