# ADR-003: Domain Ownership and Service Boundaries

**Status:** Accepted  
**Project:** WorkSphere  
**Decision:** Separate identity, workspace management, and notification delivery into independently owned application domains, communicating through explicit contracts rather than shared internal implementations.

## Context

WorkSphere combines user authentication, organization collaboration, and asynchronous notification delivery. Although these capabilities belong to the same product, they have different business rules, data lifecycles, and failure modes.

Putting everything in one service would make it easier to accidentally couple organization membership to authentication internals or make an email-delivery failure block a user-facing transaction. Conversely, splitting every feature into a separate service would introduce unnecessary distributed-system complexity.

We need clear ownership boundaries without assuming that services are independently deployed or production-ready.

## Decision

WorkSphere is organized around three application domains:

| Service | Owns | Does not own |
| --- | --- | --- |
| **Identity Service** | User accounts, credentials, authentication, sessions, OTP challenges, and account recovery | Organization membership and invitation business rules |
| **Workspace Service** | Organizations, memberships, organization roles, invitations, and workspace-specific workflows | Password verification and authentication sessions |
| **Notification Service** | Processing notification events and delivering email notifications | Deciding who may authenticate or join an organization |

Each service keeps its domain-specific controllers, services, repositories, models, and persistence operations within its own application.

The shared monorepo does not grant one service permission to import another service's private repository, model, or business-logic module.

### Cross-service interaction

Services exchange information through explicit interfaces and shared contracts. The `@worksphere/shared-contracts` package defines event types, envelopes, and payload schemas used across service boundaries.

Identity and Workspace use outbox-backed event publishing for relevant asynchronous workflows. Notification consumes events to perform delivery work. Event publication and delivery are not treated as a single distributed database transaction.

For example:

1. Identity initiates an OTP or password-reset notification workflow.
2. Identity records the relevant event in its outbox as part of the appropriate local persistence operation.
3. The outbox publisher sends the event to Kafka.
4. Notification handles the event and performs notification-specific processing.

Workspace invitation workflows similarly keep invitation rules and records within Workspace while publishing notification-related events through its own outbox.

This is an asynchronous integration boundary, not a claim of exactly-once end-to-end delivery. Retries, duplicate handling, and failure recovery require separate reliability mechanisms.

### Data ownership

A service owns the authoritative data and business invariants of its domain. Other services should not modify that data by directly calling its repositories or writing its tables.

Cross-domain information may be represented locally where needed, but a local representation is not automatically authoritative for the originating domain. Synchronization and stale-data behavior must be considered explicitly.

### Shared code boundaries

Shared packages may contain reusable types, contracts, validation schemas, and generic utilities. They should not become a hidden shared business-logic layer or expose private database models.

Contract changes must be assessed for compatibility with existing producers and consumers.

## Alternatives Considered

### Single backend application

**Advantages:** Simpler runtime, local calls, and fewer distributed failure modes.

**Disadvantages:** Greater coupling between unrelated domains and less explicit ownership as the platform expands.

Not selected as the long-term organization of WorkSphere's backend.

### Highly granular microservices

**Advantages:** Narrow responsibilities and potentially independent scaling or delivery.

**Disadvantages:** More networking, deployment, observability, and data-consistency overhead for limited benefit at the current project stage.

Not selected; boundaries follow meaningful business capabilities rather than individual features.

### Domain-oriented services with explicit contracts

**Advantages:** Clear ownership, easier reasoning about changes, and separation of synchronous business transactions from asynchronous side effects.

**Trade-offs:** Cross-service contracts, eventual consistency, retries, and operational complexity.

Selected for WorkSphere.

## Consequences

### Positive

- Authentication and organization-management rules have distinct owners.
- Notification processing can evolve without embedding email delivery into domain business logic.
- Shared contracts make integration points explicit.
- Each domain can apply local transactions to its own data.
- Service-specific tests can focus on domain invariants and integration contracts.

### Trade-offs

- Asynchronous workflows may be eventually consistent.
- Events can be delayed, duplicated, or fail; consumers must handle those possibilities.
- Cross-domain projections may lag behind their sources.
- Contract evolution requires coordination.
- Separate service folders alone do not guarantee runtime isolation, independent deployments, or mature production operations.

## Architectural Constraints

1. No direct imports of another service's private repositories, models, or business logic.
2. No cross-service writes to another domain's authoritative tables.
3. Share public contracts through supported shared packages rather than deep source-path imports.
4. Keep domain decisions with the service that owns the relevant business invariant.
5. Treat event processing as asynchronous and potentially at-least-once; do not assume exactly-once delivery.
6. Use local database transactions for local consistency; do not imply a transaction spans PostgreSQL and Kafka.

## Scope and Limitations

This ADR establishes domain responsibilities and integration principles. It does **not** prescribe the full outbox algorithm, Kafka retry/DLQ strategy, notification idempotency implementation, or deployment topology. Those deserve dedicated architecture documentation and decisions.

The services are under active development; this ADR does not assert that the full platform has been production-deployed.

## Related Decisions

- **ADR-001:** Monorepo Architecture with npm Workspaces and Turborepo
- **ADR-002:** JWT Authentication with Database-Backed Sessions
- **Shared Contracts:** `docs/architecture/shared-contracts.md` (implementation examples should be kept aligned with current contracts)

## Outcome

WorkSphere uses domain-oriented service boundaries: Identity establishes who the user is, Workspace governs collaboration and membership, and Notification handles message delivery. Integration happens through explicit contracts while each service retains responsibility for its own business rules and persistence.
