# Rate Limiting Architecture

## Overview

Identity Service uses Redis-backed counters to limit authentication-related operations.

The implementation follows an expiring fixed-window counter strategy.

## Configured Policies

| Operation | Limit | Window |
|---|---|---|
| Login failures | 5 | 15 minutes |
| OTP generation | 5 | 15 minutes |
| MFA verification | 5 | 5 minutes |
| Forgot-password requests | 3 | 15 minutes |

The configured limits describe the current policies but do not imply atomic enforcement.

## Counter Mechanism

RateLimiterService supports:

- consume: increment the counter and determine whether an operation is allowed.
- check: inspect the current counter.
- increment: record an attempt.
- reset: delete a counter.
- getRetryAfter: retrieve remaining TTL.

The first increment initializes the counter expiration.

## Application Usage

### Login

The login workflow checks the counter before credential verification.

Failed credential verification increments the counter.

Successful credential verification resets it.

### OTP Generation

OTP generation consumes a rate-limit attempt before generating an OTP.

### MFA Verification

MFA verification consumes an attempt before OTP validation.

### Forgot Password

The password-recovery workflow checks the current counter and increments it after the relevant operation.

## OTP Attempt Limits

OTP-specific verification counters are additional to the authentication rate limiter.

They track failed OTP verification attempts and participate in challenge lockout.

## Current Limitations

Redis INCR and EXPIRE are executed as separate operations.

If the process fails between these operations, a counter may remain without an expiration.

Check and increment operations are also separate, allowing concurrent requests to pass the same limit check.

OTP attempt enforcement requires additional atomicity.

## Future Improvements

- Atomic counter initialization and expiration.
- Atomic rate-limit decisions.
- Concurrency-safe OTP attempt consumption.
- Additional rate-limit dimensions where required.
- Metrics for rejected authentication requests.
- Explicit Redis failure policies.

Alternative strategies such as token buckets and sliding windows may become appropriate as requirements evolve.