# Project Structure

## Repository Layout

```text
SaasPlatform/
├── apps/
│   ├── identity-service/
│   ├── workspace-service/
│   ├── notification-service/
│   └── ui/
├── packages/
│   └── shared-contracts/
├── docs/
│   ├── adrs/
│   ├── architecture/
│   ├── debug-logs/
│   └── commands.md
├── infra/
├── docker-compose.yml
├── package.json
└── turbo.json
```

## Applications

### Identity Service

Owns platform users, authentication, sessions, MFA and password-related workflows.

### Workspace Service

Owns organizations, memberships and local platform-user projections.

### Notification Service

Consumes supported domain events and processes email notifications.

### UI

Provides the Angular frontend and authentication interfaces.

## Shared Packages

The shared-contracts package contains event envelopes, payload types and runtime validation schemas.

Shared packages must not introduce dependencies on individual service internals.

## Infrastructure

The infrastructure directory contains supporting configuration, including PostgreSQL initialization and Nginx configuration.

The root Docker Compose file defines the local application and infrastructure topology.

## Documentation

- ADRs describe architectural decisions and trade-offs.
- Architecture documents describe implementation and system behavior.
- Debug logs preserve historical engineering investigations.
- Development commands provide operational references.

## Related Documents

- [Monorepo Structure](monorepo-structure.md)
- [Backend Architecture](backend-architecture.md)
- [Frontend Architecture](frontend-arhcitecture.md)