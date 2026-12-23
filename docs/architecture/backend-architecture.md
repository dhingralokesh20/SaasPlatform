# Backend Architecture

## Overview

WorkSphere uses a service-oriented backend architecture implemented using Node.js, TypeScript, Express and PostgreSQL.

Backend responsibilities are divided among Identity, Workspace and Notification services.

Each service maintains its own business logic and persistence layer while communicating through explicit service boundaries.

## Service Responsibilities

| Service | Domain |
|---|---|
| Identity | Authentication, platform users, sessions, MFA and password recovery |
| Workspace | Organizations, memberships and local user projections |
| Notification | Event consumption, email persistence, templates and delivery |

## Request Processing

Identity and Workspace services expose HTTP APIs using a layered architecture.

```mermaid
flowchart TD
    Request --> Routes
    Routes --> Middleware
    Middleware --> Controllers
    Controllers --> Services
    Services --> Repositories
    Repositories --> Database[(PostgreSQL)]
    Services --> Redis[(Redis)]
```

### Routes

Define endpoints, associate middleware and delegate requests to controllers.

Routes are registered through a configuration-driven route registration mechanism.

### Middleware

Handles cross-cutting request concerns such as:

- Authentication.
- Session validation where required.
- Request normalization.
- Schema validation.
- Organization membership validation.

### Controllers

Translate incoming HTTP requests into service calls and return standardized responses.

Application business logic should remain within service-layer components.

### Services

Implement business operations and coordinate transactions, repositories and infrastructure dependencies.

### Repositories

Encapsulate database interaction and persistence operations.

Sequelize is used for model definitions, transactions and database queries.

## Asynchronous Processing

Not every business operation executes entirely within an HTTP request.

Identity and Workspace use transactional outbox workers to publish domain events.

Notification Service consumes supported events and creates persistent email records.

A separate background worker processes queued emails.

## Database Strategy

Services use separate logical PostgreSQL databases within the local PostgreSQL instance.

Redis is used for selected temporary operations, including:

- OTP verification state.
- Authentication-related challenges.
- Rate limiting.
- Organization creation idempotency.

PostgreSQL remains the authoritative store for persistent domain records.

## Transaction Management

Database transactions coordinate operations that must succeed or fail together.

Examples include:

- User registration and session creation.
- Refresh-token rotation.
- OTP record and outbox-event creation.
- Password-reset token and event creation.
- Organization and initial membership creation.

Transactions do not extend across PostgreSQL, Redis, Kafka or external email providers.

Cross-system failure handling requires explicit recovery and reconciliation strategies.

## Validation and Error Handling

WorkSphere uses Zod for request and event validation.

Application errors provide structured error codes and HTTP responses.

Unexpected internal failures are handled by centralized error middleware.

## Architectural Constraints

- Avoid direct runtime access to another service's database.
- Keep shared packages focused on cross-service contracts.
- Avoid holding database transactions open during external network operations.
- Treat asynchronous event processing as potentially duplicated.
- Enforce authorization within the owning service.

The current user-projection synchronization script is an explicit exception to the direct-database-access guideline.

## Related Documentation

- [Architecture Overview](architecture-overview.md)
- [Event-Driven Architecture](event-driven-architecture.md)
- [Transactional Outbox](outbox-pattern.md)
- [Architecture Decision Records](../adrs/)