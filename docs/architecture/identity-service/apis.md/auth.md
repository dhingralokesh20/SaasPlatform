# Authentication API Reference

## Overview

Identity Service exposes authentication endpoints under the service-local `/auth` route prefix.

Examples below refer to the Identity Service directly.

When using a gateway, apply its configured routing prefix.

## Endpoint Summary

| Method | Endpoint | Purpose |
|---|---|---|
| POST | /auth/register | Register a platform user |
| POST | /auth/login | Authenticate credentials |
| POST | /auth/verifyMFA | Verify an MFA challenge |
| POST | /auth/resendMFA | Request another MFA OTP |
| POST | /auth/refreshToken | Rotate authentication tokens |
| POST | /auth/logout | Revoke current session |
| POST | /auth/logoutAll | Revoke all user sessions |
| GET | /auth/me | Retrieve authenticated context |
| POST | /auth/password/forget | Request password reset |
| POST | /auth/password/validateRequest | Validate reset token |
| POST | /auth/password/reset | Reset the password |

## Registration

`POST /auth/register`

Request:

```json
{
  "email": "user@example.com",
  "password": "ExamplePassword!123",
  "username": "exampleuser",
  "firstName": "Example",
  "lastName": "User"
}
```

Successful registration returns HTTP 201 and sets accessToken and refreshToken cookies.

The response data contains user information.

## Login

`POST /auth/login`

Request:

```json
{
  "email": "user@example.com",
  "password": "ExamplePassword!123",
  "rememberMe": false
}
```

If MFA is required:

```json
{
  "success": true,
  "data": {
    "requiresMfa": true,
    "challengeId": "challenge-id"
  }
}
```

If MFA is not required, the response contains user information and authentication cookies are set.

## MFA Verification

`POST /auth/verifyMFA`

```json
{
  "challengeId": "challenge-id",
  "otp": "123456"
}
```

Successful verification establishes a session and sets authentication cookies.

## Resend MFA

`POST /auth/resendMFA`

```json
{
  "challengeId": "challenge-id"
}
```

Resend is subject to OTP lifecycle and rate-limit restrictions.

## Refresh Token

`POST /auth/refreshToken`

The refresh token is read from the refreshToken cookie.

An empty JSON body may be supplied.

Successful refresh returns:

```json
{
  "success": true
}
```

Updated access and refresh tokens are supplied through response cookies.

## Current User

`GET /auth/me`

Requires a valid access token and active database session.

Returns the authenticated request context within the standard response envelope.

## Logout

`POST /auth/logout`

Revokes the current session and clears both authentication cookies.

## Logout All

`POST /auth/logoutAll`

Revokes all active sessions belonging to the authenticated user and clears the current authentication cookies.

## Forgot Password

`POST /auth/password/forget`

```json
{
  "email": "user@example.com"
}
```

For an eligible account, the password-reset token and notification event are persisted transactionally.

Email delivery is asynchronous.

## Validate Reset Token

`POST /auth/password/validateRequest`

```json
{
  "token": "reset-token"
}
```

Validates the supplied reset token against the stored reset-token record.

## Reset Password

`POST /auth/password/reset`

```json
{
  "token": "reset-token",
  "password": "NewExamplePassword!123"
}
```

Replaces the password hash and revokes existing user sessions.

The current reset-password request schema should be aligned with the registration password policy.

## Error Responses

Expected failures use structured application errors with machine-readable codes.

Authentication failures may return HTTP 401.

Request validation and rate-limit failures use the corresponding configured application errors.

## Security Notes

Authentication cookies are set with HttpOnly and SameSite=Strict, and with Secure in production.

Client applications must not assume that response bodies contain authentication tokens.

See the [Authentication Architecture](../authentication.md) for implementation details.