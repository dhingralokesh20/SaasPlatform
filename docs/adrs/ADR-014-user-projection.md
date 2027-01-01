# ADR-014: Maintain Local User Projections Across Service Boundaries

## Status

Accepted — Partially Implemented

## Context

Identity Service owns platform users and authentication-related information.

Workspace Service requires user information for organization membership management and authorization.

Direct access to Identity Service's user tables during normal Workspace operations would introduce database-level coupling between independently managed services.

Similarly, synchronous requests to Identity Service for every user lookup would add network latency and make Workspace operations dependent on Identity Service availability.

Workspace Service requires local access to a limited subset of user information.

## Decision

Maintain a local user projection within the Workspace Service database.

Identity Service remains the authoritative source of platform-user information.

Workspace Service maintains the fields required for its own business operations without owning user credentials or authentication state.

The intended architecture uses asynchronous domain events to synchronize the projection.

The current implementation uses a standalone database synchronization script as an initial population and reconciliation mechanism.

## Alternatives

### 1. Shared User Database

Allow both services to read the same user tables.

Advantages:

- Access to current user information.
- Minimal data duplication.

Disadvantages:

- Strong database-schema coupling.
- Reduced service independence.
- Increased exposure of identity-related data.
- Changes to user storage can affect multiple services.

### 2. Synchronous Identity Service API

Workspace Service requests user information from Identity Service whenever required.

Advantages:

- Identity Service retains ownership of user data.
- Responses can reflect the current authoritative state.

Disadvantages:

- Additional network latency.
- Increased dependency on Identity Service availability.
- Potential cascading failures.
- Higher request load on Identity Service.

### 3. Local User Projection

Maintain the required subset of user fields within Workspace Service.

Advantages:

- Local database access.
- Reduced synchronous service communication.
- Independent query optimization.
- Support for local relational constraints.

Disadvantages:

- Eventual consistency.
- Data synchronization and reconciliation requirements.
- Potentially stale authorization-related information.

This approach is selected.

## Data Ownership

### Identity Service

Authoritative owner of:

- Platform-user identity.
- User credentials.
- Authentication.
- Sessions.
- Account lifecycle.

### Workspace Service

Authoritative owner of:

- Organizations.
- Organization memberships.
- Organization-specific relationships.

Workspace Service additionally stores a projection of users owned by Identity Service.

It must not become a separate authoritative source of identity information.

## User Projection Model

The `platform_users` table contains:

- User ID.
- Email.
- First name.
- Last name.
- Profile picture.
- Account status.
- Creation and update timestamps.

The projected user identifier matches the corresponding Identity Service user identifier.

Supported projection statuses:

- ACTIVE
- INACTIVE
- SUSPENDED

Authentication credentials and session records are not replicated into this table.

## Current Implementation

### Initial Synchronization

Workspace Service provides a standalone `sync-platform-users` script.

The script:

1. Connects to Identity and Workspace databases.
2. Reads user identifiers, names, emails and account statuses from Identity Service.
3. Transforms the source records into platform-user projections.
4. Performs a bulk insert or update using the user identifier.
5. Closes both database connections.

The synchronization operation can be executed repeatedly to update existing projections.

The current script reads directly from the Identity database and requires database credentials for both services.

### Local Authorization

Workspace Service first validates the authenticated request.

The platform-user validation middleware then:

1. Extracts the authenticated user identifier.
2. Queries the local user projection.
3. Rejects requests if the projection does not exist.
4. Rejects requests if the projected account is not ACTIVE.

Organization-specific authorization checks are performed separately through membership queries.

### Local Referential Integrity

Membership records reference the local `platform_users` table through a foreign key.

This enables Workspace Service to enforce relational integrity without cross-database foreign key constraints.

## Intended Event-Driven Synchronization

Future synchronization should publish user lifecycle events from Identity Service using its transactional outbox.

Examples of proposed events include:

- User registered.
- User profile updated.
- User email changed.
- User suspended.
- User reactivated.
- User deactivated.

Workspace Service should consume these events and update the corresponding local projection.

Projection consumers must support idempotent processing and protect against outdated events overwriting newer user information.

These lifecycle events and their Workspace consumers are not currently implemented.

## Consistency Model

Local projections introduce eventual consistency between Identity and Workspace services.

Changes made by Identity Service may not immediately be visible in Workspace Service.

Possible failure scenarios include:

- A newly registered user is temporarily missing from Workspace Service.
- A suspended user remains ACTIVE in a stale projection.
- An outdated email remains associated with organization membership data.
- A synchronization failure leaves incomplete projections.

Authorization-sensitive changes require explicit freshness and revocation policies.

Local availability must not be confused with guaranteed consistency.

## Consequences

### Benefits

- Independent service data ownership.
- Efficient local user and membership queries.
- Reduced runtime dependence on Identity Service.
- Local database referential integrity.
- Limited replication of identity information.

### Trade-offs

- Duplicate storage of selected user attributes.
- Eventual consistency across services.
- Additional synchronization infrastructure.
- Reconciliation requirements.
- Security implications when account statuses become stale.

## Implementation Update (USER_REGISTERED projection)

Identity Service writes a `USER_REGISTERED` outbox event in the same
transaction as the user and session. Workspace Service consumes
`identity.events` as consumer group `workspace-identity-service` and creates
the `platform_users` row together with a `processed_events` inbox row in one
transaction (`ON CONFLICT DO NOTHING` on both), so redelivery and concurrent
duplicates are idempotent and an existing projection is never overwritten by a
replayed registration. Invitation acceptance returns
`USER_PROJECTION_UNAVAILABLE` (HTTP 409) while the projection is missing. See
`docs/architecture/workspace-service/invitation-lifecycle.md`.

## Current Limitations

- Only registration is event-driven; the sync script remains the backfill for
  users registered before the consumer existed (beyond Kafka retention).
- Account suspension and profile changes are not automatically propagated.
- Malformed identity events are logged and skipped (no Workspace DLQ).
- The synchronization script loads all source users into memory.
- Users missing from the source database are not explicitly reconciled.
- Projection records do not track source versions.
- The script introduces a direct cross-service database dependency.

## Future Improvements

- Publish user lifecycle events through the Identity outbox.
- Implement idempotent Workspace projection consumers.
- Introduce source sequence numbers or aggregate versions.
- Prevent outdated events from overwriting newer projection state.
- Implement paginated reconciliation and backfill.
- Define projection-lag and authorization-freshness policies.
- Restrict direct Identity database credentials to controlled migration and reconciliation tooling.
- Introduce monitoring for missing and stale projections.

## References

- ADR-003: Service Boundaries
- ADR-009: Transactional Outbox Pattern
- ADR-011: Multi-tenant Membership Model
- `apps/workspace-service/src/scripts/sync-platform-users.ts`
- `apps/workspace-service/src/db/models/platform-user.model.ts`
- `apps/workspace-service/src/middleware/validatePlatformUser.ts`
- `apps/workspace-service/src/repositories/membership.repository.ts`