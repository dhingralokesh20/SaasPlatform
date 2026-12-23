# WorkSphere Documentation

This directory contains architectural decisions, implementation details, development instructions and engineering notes for WorkSphere.

For the project introduction, feature status and technology stack, see the [project README](../README.md).

## Getting Started

- [Development Setup](architecture/development-setup.md)
- [Development Commands](commands.md)
- [Debugging Services](architecture/debugging.md)

## System Architecture

- [System Overview](architecture/system-overview.md)
- [Architecture Overview](architecture/architecture-overview.md)
- [Backend Architecture](architecture/backend-architecture.md)
- [Frontend Architecture](architecture/frontend-arhcitecture.md)
- [Monorepo Structure](architecture/monorepo-structure.md)

## Distributed Systems and Messaging

- [Event-Driven Architecture](architecture/event-driven-architecture.md)
- [Transactional Outbox](architecture/outbox-pattern.md)
- [Shared Contracts](architecture/shared-contracts.md)

## Identity Service

- [Authentication Architecture](architecture/identity-service/authentication.md)
- [Session Management](architecture/identity-service/session-management.md)
- [Refresh Token Rotation](architecture/identity-service/refresh-token-rotation.md)
- [OTP Architecture](architecture/identity-service/otp-architecture.md)
- [Authentication State Machines](architecture/identity-service/state-machines.md)
- [Request Sanitization](architecture/identity-service/request-sanitization.md)
- [Rate Limiting](architecture/rate-limiting.md)

## Notification Service

- [Service Overview](architecture/notification-service.md)
- [Technical Flow](architecture/notification-service-technical-flow.md)

## API Standards

- [API Conventions](architecture/api-convention.md)
- [Error Handling](architecture/error-handling.md)

## Architecture Decision Records

The [ADR directory](adrs/) documents significant engineering decisions, alternatives, trade-offs and known implementation limitations.

ADRs explain why a particular architectural approach was selected.

Architecture documents describe how the system currently works.

## Engineering Investigations

The [debug-logs directory](debug-logs/) contains development investigations and troubleshooting notes.

## Documentation Status

WorkSphere is under active development.

Some detailed service documents describe earlier implementations or proposed designs.

The primary architecture overview and ADRs should explicitly distinguish implemented functionality from future work.

The current source code remains authoritative when discrepancies exist.