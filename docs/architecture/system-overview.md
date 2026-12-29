# WorkSphere — System Overview

## Purpose

WorkSphere is a multi-tenant SaaS platform under active development.

The project explores the engineering challenges involved in building a reliable, modular platform where users can participate in multiple organizations.

Its primary focus is backend engineering, distributed systems, authentication and system reliability.

## Current Capabilities

### Identity and Authentication

- User registration and login.
- Multi-factor authentication.
- Session management.
- Refresh-token rotation.
- Password recovery.
- OTP generation and verification.
- Rate limiting.

### Organization Management

- Organization and membership data models.
- Organization listing, updates and deactivation.
- Organization creation (currently failing because the initial membership is missing its email, tracked as WS-017).
- Local user projections.
- Initial organization invitation creation workflow.

Organization permissions, automated user synchronization and the complete invitation lifecycle remain under development.

### Notifications

- Kafka-based event consumption.
- Shared event validation.
- Idempotent email queue creation.
- OTP and password-reset emails.
- Invitation email handling.
- Background email processing.

### Platform Foundation

- Independently structured backend services.
- PostgreSQL-backed persistence.
- Redis-backed temporary state.
- Transactional event publishing.
- Persistent producer retries and failure recovery.
- Angular frontend.
- Docker-based local infrastructure.

## Technology Stack

| Layer | Technologies |
|---|---|
| Frontend | Angular, TypeScript, Angular Material, Tailwind CSS, RxJS |
| Backend | Node.js, TypeScript, Express, Sequelize |
| Data storage | PostgreSQL, Redis |
| Messaging | Apache Kafka |
| Infrastructure | Docker Compose, Nginx |
| Monorepo | npm workspaces, Turborepo |
| Validation | Zod |
| Testing | Vitest |

## Design Principles

- Explicit ownership of service data.
- Reliable asynchronous communication.
- Concurrency-aware database operations.
- Security-conscious handling of authentication information.
- Clear documentation of architectural trade-offs.
- Maintainability over premature optimization.

## Current Limitations

WorkSphere is a personal engineering project, not a production-deployed SaaS product.

Several workflows and reliability mechanisms remain incomplete, including:

- Complete invitation acceptance and revocation.
- Fine-grained organization authorization.
- Automated user projection synchronization.
- End-to-end consumer retry and dead-letter processing.
- Production-grade observability.

## Future Direction

- Organization collaboration features.
- Role-based access control.
- Real-time communication.
- File management.
- Notification preferences.
- Operational monitoring and recovery tooling.

## Further Reading

- [Architecture Overview](architecture-overview.md)
- [Architecture Decision Records](../adrs/)
- [Development Setup](development-setup.md)