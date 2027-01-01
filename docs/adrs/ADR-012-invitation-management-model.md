# ADR-012: Model Organization Invitations as Independent Lifecycle Entities

## Status

Accepted — Partially Implemented

## Context

Organizations must be able to invite new members, including individuals who may not yet have a WorkSphere account.

An invitation is not equivalent to a membership.

Membership represents an established relationship with an organization, whereas an invitation represents a temporary opportunity to establish that relationship.

Invitations require independent management of:

- Intended recipient.
- Inviting organization.
- Inviting member.
- Expiration.
- Acceptance and revocation.
- Duplicate invitation prevention.
- Reliable notification delivery.

## Decision

Represent invitations as independent database entities rather than immediately creating organization memberships.

Use cryptographically random opaque invitation tokens.

Store token hashes in invitation records rather than plaintext tokens.

Associate invitation creation and notification event creation within the same PostgreSQL transaction.

## Alternatives

### 1. Create Memberships Immediately

Create an organization membership when an invitation is issued.

This simplifies initial implementation but mixes unaccepted access requests with established memberships and requires additional lifecycle handling.

### 2. Stateless JWT Invitations

Generate signed tokens containing invitation details.

This allows token verification without immediately querying the database.

However, revocation, single-use enforcement and invitation lifecycle tracking generally require server-side state.

### 3. Database-Backed Opaque Tokens

Generate random invitation tokens and store their corresponding hashes in a database.

This supports explicit invitation state, expiration tracking and future revocation and single-use enforcement.

It requires a database lookup during redemption.

This approach is selected for WorkSphere.

## Invitation Data Model

Each invitation contains:

- Invitation identifier.
- Organization identifier.
- Recipient email.
- Inviting membership identifier.
- Token hash.
- Status.
- Expiration timestamp.
- Acceptance timestamp.
- Creation and update timestamps.

The inviter references a membership rather than only a platform user, preserving the organization-specific context of the invitation.

## Invitation Lifecycle

The data model defines the following states:

- PENDING
- ACCEPTED
- DECLINED
- EXPIRED
- REVOKED
- INVALID

The implemented invitation creation workflow initializes records in the PENDING state.

Acceptance, decline, revocation and expiration transitions are future implementation work.

## Implementation

### Authorization

Invitation creation requires:

- An authenticated platform user.
- An active platform-user projection.
- An active membership in the target organization.
- An active organization.

Fine-grained invitation permissions are not yet implemented.

### Bulk Invitation Validation

The API supports up to 20 email addresses per request.

Email addresses are normalized by trimming whitespace and converting them to lowercase.

Duplicate addresses within the request are removed.

Each recipient is validated before any invitation is created.

The validation detects:

- Invalid email addresses.
- Self-invitations.
- Existing organization memberships.
- Existing pending invitations.

If any recipient fails validation, the complete request is rejected.

This provides all-or-nothing batch behavior rather than partial invitation creation.

### Token Generation

Each invitation receives a token generated from 32 cryptographically random bytes.

The token is represented as a hexadecimal string.

SHA-256 is used to derive the stored token hash.

Invitations have a configured validity period of seven days.

High-entropy random tokens do not require computationally expensive password-hashing algorithms in the same way that low-entropy user-selected passwords do.

### Atomic Event Creation

Invitation records and their corresponding invitation-created outbox events are persisted within the same database transaction.

If invitation or event persistence fails, the entire batch is rolled back.

The notification event contains the invitation URL, recipient email, organization identifier and expiration information.

Notification Service consumes the event and creates an idempotent email record.

### Token Exposure Boundary

The invitation table stores only the token hash.

However, notification delivery requires the original token to be included in the invitation URL.

The current implementation persists that URL in the outbox payload and notification email payload.

Therefore, token hashing currently protects the invitation table but does not eliminate plaintext bearer-token exposure throughout the complete delivery pipeline.

## Intended Redemption Workflow

Future invitation acceptance should:

1. Authenticate the recipient.
2. Hash the submitted invitation token.
3. Retrieve the corresponding invitation.
4. Validate the invitation state and expiration.
5. Verify that the authenticated recipient matches the invited email.
6. Verify that the organization remains active.
7. Create or reactivate the appropriate membership.
8. Mark the invitation as accepted.
9. Persist any corresponding domain event.

Membership creation and invitation consumption should occur within the same transaction.

Concurrent redemption attempts must be controlled using locking or equivalent conditional database updates.

This workflow is not yet implemented.

## Consequences

### Benefits

- Invitations remain independent of established memberships.
- User registration and invitation creation are decoupled.
- Token validity can be managed independently.
- Batch validation avoids accidental partial invitation creation.
- Invitation records and notification events are persisted atomically.
- The data model supports future revocation and acceptance auditing.

### Trade-offs

- Additional database entities and lifecycle management.
- Token redemption requires a database lookup.
- Expiration and revocation require explicit enforcement.
- Asynchronous delivery may be delayed.
- Sensitive token material must be protected across the notification pipeline.

## Implementation Update (invitation lifecycle MVP)

Creation, listing, acceptance, revocation, resend and expiration handling are
now implemented. See `docs/architecture/workspace-service/invitation-lifecycle.md`
for the contracts, concurrency guarantees and policy decisions.

Resolved since the original decision:

- Expired PENDING invitations no longer block reinvitation (migration 010
  expires existing ones; creation expires lapsed rows in-transaction).
- A partial unique index enforces one PENDING invitation per organization and
  email; a unique index covers `tokenHash`.
- Membership validation distinguishes ACTIVE, SUSPENDED and REMOVED.
- Redemption is single-use and serialized with row-level locks; resend
  replaces the token hash atomically with its outbox event.
- Invitation operations are rate limited.

## Current Limitations

- Plaintext invitation URLs remain in persisted notification-related payloads.
- Acceptance trusts the authenticated (JWT) email; Identity does not verify
  email ownership, so token possession is the only proof of mailbox control.
- No invitation permissions beyond active membership (no RBAC).
- Expiry is persisted lazily; there is no cleanup job.
- Decline is not implemented.

## Future Improvements

- Implement invitation acceptance, decline, revocation and resend.
- Enforce expiration during validation and redemption.
- Introduce concurrency-safe pending-invitation uniqueness.
- Implement recipient identity verification.
- Protect invitation token material across the notification pipeline.
- Introduce organization-level invitation permissions.
- Add auditing and rate limiting for invitation operations.
- Define cleanup and retention policies for expired invitations.