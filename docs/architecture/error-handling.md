# Error Handling

## Overview

WorkSphere uses application-specific errors and centralized Express error middleware to separate business failures from unexpected internal errors.

## HTTP Error Flow

```mermaid
flowchart TD
    Request --> Controller
    Controller --> Service
    Service --> Error[Application or System Error]
    Error --> Middleware[Error Middleware]
    Middleware --> Response[Structured HTTP Response]
```

## Application Errors

Expected failures are represented using AppError and service-specific error configurations.

Examples include:

- Invalid credentials.
- Expired OTP.
- Unauthorized requests.
- Validation failures.
- Resource not found.

Application errors provide an HTTP status, error code, message and optional contextual data.

## Unexpected Errors

Unhandled internal errors produce a generic HTTP 500 response.

The Identity Service includes stack information and selected error-cause details in non-production environments.

Production responses omit these development-only details.

## Event Processing Errors

Notification Service uses a separate failure classification for Kafka processing.

PermanentEventError represents errors such as malformed messages, invalid event schemas and unsupported routes.

Other failures are treated as potentially transient.

The active Kafka adapter logs and propagates failures.

Retry-aware processing and dead-letter components are not yet fully integrated.

## Design Guidelines

- Do not expose secrets through error responses.
- Keep machine-readable error codes stable.
- Avoid leaking credentials or sensitive payloads in logs.
- Distinguish validation failures from internal infrastructure failures.
- Preserve relevant transaction and failure context.

## Future Improvements

- Cross-service correlation identifiers.
- Structured error observability.
- Consistent logging redaction.
- Error metrics and alerting.
- Unified error contracts where appropriate.