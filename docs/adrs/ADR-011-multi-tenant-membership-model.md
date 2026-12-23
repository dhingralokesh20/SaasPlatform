# ADR-011: Model Multi-tenancy Through Organizations and Memberships

## Status

Accepted

## Context

WorkSphere is a multi-tenant collaboration platform where a single user may participate in multiple organizations.

A user's platform identity must remain independent of their relationship with an individual organization.

Directly associating an organization identifier with a user would restrict the user to a single organization or require duplicate user accounts.

The architecture must support:

- Multiple organizations per user.
- Multiple users per organization.
- Organization-specific membership state.
- Tenant-scoped resource access.
- Independent identity and organization lifecycles.
- Future organization-specific roles and permissions.

## Decision

Represent tenants as organizations and establish a many-to-many relationship between users and organizations through a dedicated membership entity.

Identity Service owns platform identity.

Workspace Service owns organizations, memberships and invitations, while maintaining a local projection of platform users.

Use a shared PostgreSQL schema within Workspace Service, with organization identifiers representing logical tenant boundaries.

## Alternatives

### 1. Organization Identifier on the User Record

Associate each user directly with an organization.

This approach is simple but limits users to a single organization and couples identity to tenant membership.

### 2. Separate Schema per Organization

Create an isolated PostgreSQL schema for every tenant.

This provides stronger structural separation but complicates migrations, connection management and cross-organization queries.

### 3. Separate Database per Organization

Provide dedicated database infrastructure for each tenant.

This offers greater isolation and tenant-specific scaling but significantly increases operational costs and provisioning complexity.

### 4. Shared Schema with Explicit Memberships

Maintain organizations and memberships within a shared database schema.

This supports many-to-many relationships, simpler provisioning and centralized migrations.

Application queries must explicitly enforce tenant access boundaries.

This approach is selected for WorkSphere's current requirements.

## Data Model

### Platform User

Represents a local projection of a user managed by Identity Service.

Workspace Service uses this projection to validate user availability and status without directly querying the Identity Service database.

### Organization

Represents a tenant within WorkSphere.

Contains:

- Unique organization identifier.
- Name.
- Globally unique slug.
- Description.
- Logo.
- Status.

Supported organization states:

- ACTIVE
- DISABLED

### Membership

Represents the association between a platform user and an organization.

Contains:

- Membership identifier.
- User identifier.
- Organization identifier.
- User email.
- Membership status.

Supported membership states:

- ACTIVE
- SUSPENDED
- REMOVED

A database-level composite unique constraint on user ID and organization ID prevents duplicate memberships.

Foreign key constraints maintain referential integrity within the Workspace database.

## Implementation

### Organization Creation

Organization creation is designed to persist:

1. The organization.
2. The initial active membership for its creator.
3. The organization-created outbox event.

These operations execute within one PostgreSQL transaction.

This prevents partially created organizations without their initial membership or corresponding event.

### Request Idempotency

Organization creation requires an idempotency key.

Redis is used to track request processing state, scoped to the requesting user and idempotency key.

An in-progress record is acquired atomically using SET with NX and expiration.

A repeated request:

- Receives an in-progress response if the original operation is still executing.
- Receives the stored response if the original operation completed successfully.

Processing records expire after five minutes.

Completed responses expire after 24 hours.

Redis idempotency tracking is not atomic with the PostgreSQL business transaction.

### Tenant Access Validation

Workspace operations validate that the authenticated user exists in the platform-user projection and remains active.

Organization-specific operations validate the user's membership.

Membership queries also verify that the associated organization remains active.

This prevents inactive memberships and disabled organizations from being returned through normal organization access queries.

### Organization Deactivation

Organizations are disabled through a status update rather than physical deletion.

The organization status change and corresponding domain event are persisted within the same transaction.

Existing organization and membership records are preserved.

## Consequences

### Benefits

- Users can participate in multiple organizations.
- Identity and organization membership remain independent.
- Tenant-specific lifecycle management becomes possible.
- Duplicate memberships are prevented by database constraints.
- Organization provisioning does not require separate database infrastructure.
- The model can be extended with organization-specific roles.

### Trade-offs

- Every tenant-scoped query must enforce the correct organization boundary.
- Shared infrastructure introduces resource contention between tenants.
- User projections introduce eventual consistency.
- Membership lookups add authorization-related database queries.
- Redis-based request idempotency introduces cross-system consistency limitations.

## Current Limitations

- Fine-grained organization roles and permissions are not implemented.
- Organization update and deactivation currently rely on active membership rather than administrative privileges.
- The organization creation path currently omits the required membership email field.
- Redis idempotency completion occurs after the database transaction commits, leaving a failure window.
- Idempotency records do not currently validate that repeated requests contain the same payload.
- Database-level row security is not implemented.

## Future Improvements

- Introduce organization ownership and role-based access control.
- Define explicit permission policies for administrative actions.
- Strengthen tenant isolation across all resource queries.
- Implement request fingerprinting and stronger idempotency guarantees.
- Define membership reactivation and removal workflows.
- Consider PostgreSQL row-level security as defense in depth.
- Introduce tenant-aware resource limits and partitioning when required.