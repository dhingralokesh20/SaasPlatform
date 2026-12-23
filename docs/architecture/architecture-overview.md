# WorkSphere Architecture Overview

## Overview

WorkSphere is a multi-tenant SaaS platform built to explore authentication, distributed systems, service boundaries and reliable asynchronous communication.

The project uses a monorepo containing independently structured backend services, an Angular frontend and shared event contracts.

## System Architecture

```mermaid
flowchart TD
    Browser --> Nginx
    Nginx --> UI[Angular Frontend]
    Nginx --> Identity[Identity Service]
    Nginx --> Workspace[Workspace Service]

    Identity --> IDB[(Identity PostgreSQL)]
    Workspace --> WDB[(Workspace PostgreSQL)]

    Identity --> Redis[(Redis)]
    Workspace --> Redis

    IDB --> IW[Identity Outbox Worker]
    WDB --> WW[Workspace Outbox Worker]

    IW --> Kafka[Kafka Cluster]
    WW --> Kafka

    Kafka --> Notification[Notification Service]
    Notification --> NDB[(Notification PostgreSQL)]
    NDB --> EW[Email Worker]
    EW --> SMTP[Email Provider]
```

## Application Responsibilities

| Application | Responsibilities |
|---|---|
| Identity Service | Registration, authentication, MFA, sessions, password recovery |
| Workspace Service | Organizations, memberships, local user projections, initial invitation workflow |
| Notification Service | Kafka event consumption, email persistence, templates and email delivery |
| Angular Frontend | Authentication interfaces, application shell and workspace-facing UI |

## Data Ownership

Each backend service owns its logical PostgreSQL database.

Identity Service owns authentication and platform-user data.

Workspace Service owns organization-related data.

Notification Service owns email templates and delivery records.

Redis supports temporary authentication state, rate limiting and request idempotency.

Workspace Service currently includes a standalone cross-database user synchronization script. Automatic event-driven projection synchronization remains planned.

## Communication

### Synchronous Communication

The frontend communicates with backend HTTP APIs through Nginx.

### Asynchronous Communication

Identity and Workspace publish domain events through Kafka using transactional outbox workers.

Notification Service consumes supported events and persists email delivery records.

Shared event contracts provide versioned envelopes and runtime schema validation.

## Reliability Mechanisms

- Transactional outbox.
- PostgreSQL row-level locking.
- Concurrent event claiming using SKIP LOCKED.
- Persistent producer retry scheduling.
- Stale-claim recovery and fencing.
- Event ID-based email queue idempotency.
- Consumer startup recovery.

Consumer retry and dead-letter components exist but are not fully integrated into the active processing pipeline.

## Security Mechanisms

- JWT access and refresh tokens.
- PostgreSQL-backed session management.
- Refresh-token rotation under a database row lock. Reuse detection is being reworked.
- MFA using OTP challenges.
- Redis-backed rate limiting.
- AES-256-GCM encryption for OTP delivery.
- Tenant membership validation.

Known implementation limitations are documented in the relevant ADRs and engineering backlog.

## Infrastructure

The local Docker Compose environment defines:

- PostgreSQL 16.
- Redis 7.
- Three Kafka nodes operating in KRaft mode.
- Nginx.
- Identity Service.
- Workspace Service.
- Notification Service.
- Angular frontend.

## Architectural Decisions

See the [Architecture Decision Records](../adrs/) for detailed decisions, trade-offs and implementation limitations.

## Related Documentation

- [System Overview](system-overview.md)
- [Event-Driven Architecture](event-driven-architecture.md)
- [Transactional Outbox](outbox-pattern.md)
- [Shared Contracts](shared-contracts.md)
- [Notification Service](notification-service.md)
- [Development Setup](development-setup.md)