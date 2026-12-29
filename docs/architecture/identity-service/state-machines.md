# Authentication State Machines

## Overview

WorkSphere models login progression using an explicit state machine.

The state machine validates allowed transitions instead of relying exclusively on scattered conditional statements.

## Implemented States

- PASSWORD_VERIFIED
- MFA_PENDING
- AUTHENTICATED

## Transition Map

```mermaid
stateDiagram-v2
    [*] --> PASSWORD_VERIFIED
    PASSWORD_VERIFIED --> AUTHENTICATED: MFA disabled
    PASSWORD_VERIFIED --> MFA_PENDING: MFA enabled
    MFA_PENDING --> AUTHENTICATED: Verification succeeds
    AUTHENTICATED --> [*]
```

## Login Challenge

When MFA is required, Identity Service creates a Redis-backed challenge containing:

- User identifier.
- Email.
- Login state.
- Remember-me preference.

The challenge identifier is returned to the client.

Challenges expire after five minutes.

Successful MFA verification permits the transition to AUTHENTICATED and initiates session creation.

## Responsibilities

The state machine validates transition rules.

The authentication service coordinates password verification, OTP verification, session creation and challenge consumption.

## Current Limitations

Validating a state transition does not guarantee that all associated business operations execute atomically.

Concurrent MFA submissions and failures between session creation and challenge deletion require additional protection.

## Future Extensions

Potential additional state machines include:

- Registration verification.
- Password recovery.
- Account recovery.

These are not currently implemented as independent state machines.