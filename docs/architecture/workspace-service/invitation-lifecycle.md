# Invitation Lifecycle and User Projection (Implemented)

This document describes the implemented invitation MVP. ADR-012 (invitation
model) and ADR-014 (user projection) record the decisions; this page records
the resulting contracts, flows and open policy questions.

## 1. Identity → Workspace user projection

```
Identity: POST /auth/register
  BEGIN
    INSERT users
    INSERT sessions
    INSERT outbox_events (USER_REGISTERED)
  COMMIT
        │  outbox worker
        ▼
  Kafka identity.events
        │
        ├── notification-identity-service  → USER_REGISTERED acknowledged, ignored
        └── workspace-identity-service     → projection consumer
              BEGIN
                INSERT processed_events ... ON CONFLICT ("eventId") DO NOTHING
                  (no row → duplicate → stop)
                INSERT platform_users ... ON CONFLICT ("userId") DO NOTHING
              COMMIT
              (any error → rethrow → offset not committed → redelivery)
```

### `USER_REGISTERED` (schema version 1)

| Field | Value |
|---|---|
| `eventType` | `USER_REGISTERED` |
| `aggregateType` | `USER` |
| `aggregateId` | user UUID; must equal `payload.userId` |
| `payload.userId` | UUID |
| `payload.email` | email |
| `payload.firstName` / `payload.lastName` | string (≤255) or `null` |
| `payload.status` | `ACTIVE` \| `INACTIVE` \| `SUSPENDED` |

The schema is `UserRegisteredEventSchema` in `@worksphere/shared-contracts`.
Identity validates the payload with `UserRegisteredPayloadSchema` before
writing it to the outbox.

### Consumer behaviour

- Group `workspace-identity-service`, topic `identity.events`,
  `fromBeginning: true`. This only applies while the group has no committed
  offset, so the first deployment also projects registrations already in the
  topic (within Kafka retention). Users registered before that retention
  window still need `npm run sync:platform-users`.
- Other identity event types (OTP, password reset, future events) are
  acknowledged without side effects. The filter checks only the envelope's
  `eventType`.
- Unreadable messages, and `USER_REGISTERED` events that fail the schema, are
  logged and skipped. Workspace has no DLQ (out of scope), and blocking the
  partition forever would stop all later projections.
- Database failures propagate. KafkaJS does not commit the offset, retries,
  and restarts the consumer from the last committed offset.

### Transactional inbox: `processed_events`

| Column | Notes |
|---|---|
| `id` | UUID primary key |
| `eventId` | unique (`unique_processed_events_event_id`) |
| `eventType`, `aggregateId`, `source` | identifiers only; no payload is stored |
| `processedAt` | timestamp |

A replayed registration never overwrites an existing projection, because the
insert uses `ON CONFLICT DO NOTHING`. An existing row is at least as new as the
registration.

## 2. Invitation API (Workspace Service)

All organization-scoped routes go through, in order:
`AuthMiddleware`, UUID param validation, an active platform-user projection,
and an active membership in an active organization. Every query is also
scoped by `organizationId`, so a caller can never address another tenant's
invitation by id.

| Method & path | Purpose | Rate limit (per user) |
|---|---|---|
| `POST /invitation/:organizationId/create` | Create 1–20 invitations, all-or-nothing | 20 / hour |
| `GET /invitation/:organizationId/list?status=&limit=&offset=` | List invitations (`status`: PENDING, ACCEPTED, EXPIRED, REVOKED; `limit` ≤100) | — |
| `POST /invitation/:organizationId/:invitationId/revoke` | PENDING → REVOKED (repeat is a no-op). An expired invitation is recorded as EXPIRED and returns 410 `INVITATION_EXPIRED`; it is never revoked. | 60 / 15 min |
| `POST /invitation/:organizationId/:invitationId/resend` | New token and expiry, plus a new email | 60 / 15 min |
| `GET /invitation/accept-context?token=` | Read-only context (optional auth) | 60 / 15 min (per user or IP) |
| `POST /invitation/accept` `{ token }` | Accept as the authenticated user | 10 / 15 min |

Tokens must be 64 hex characters (32 random bytes).

### List item

```json
{
  "id": "uuid", "organizationId": "uuid", "email": "bob@acme.test",
  "status": "PENDING | ACCEPTED | EXPIRED | REVOKED",
  "expiresAt": "...", "acceptedAt": null, "revokedAt": null,
  "lastSentAt": "...", "resendCount": 0, "createdAt": "...",
  "invitedBy": { "membershipId": "uuid", "email": "admin@acme.test" }
}
```

`status` is the effective status: a PENDING invitation past `expiresAt` is
reported as EXPIRED. Token hashes are never returned.

### Accept context

```json
{
  "invitationId": "uuid", "email": "bob@acme.test",
  "organization": { "id": "uuid", "name": "Acme" },
  "expiresAt": "...", "authenticated": true, "emailMatches": true,
  "currentUserEmail": "bob@acme.test"
}
```

`currentUserEmail` is only present for authenticated callers.

### Accept result

```json
{ "membershipId": "uuid", "organizationId": "uuid", "alreadyAccepted": false }
```

`alreadyAccepted: true` is returned when the same recipient re-submits after a
successful accept, for example a double click or a retry after a timeout.

### Error codes

| Code | HTTP | When |
|---|---|---|
| `INVITATION_VALIDATION_FAILED` | 400 | `data.errors[]` lists `{ email, code }` with code `INVALID_EMAIL`, `SELF_INVITATION`, `ALREADY_MEMBER`, `MEMBERSHIP_SUSPENDED` or `ALREADY_INVITED` |
| `INVITATION_NOT_FOUND` | 404 | Unknown token or id (including other tenants' ids and superseded tokens) |
| `INVITATION_EXPIRED` | 410 | Past `expiresAt` (persisted as EXPIRED) |
| `INVITATION_REVOKED` | 410 | Revoked |
| `INVITATION_ALREADY_ACCEPTED` | 409 | Accepted by someone else, or no active membership remains |
| `INVITATION_NOT_PENDING` | 409 | Revoke or resend of a non-pending invitation |
| `INVITATION_EMAIL_MISMATCH` | 403 | Authenticated email ≠ invited email |
| `ORGANIZATION_INACTIVE` | 403 | Organization disabled |
| `USER_PROJECTION_UNAVAILABLE` | 409 | No `platform_users` row yet (projection lag) |
| `PLATFORM_USER_INACTIVE` | 403 | Projected user is INACTIVE or SUSPENDED |
| `MEMBERSHIP_SUSPENDED` | 403 | Suspended membership; never lifted by an invitation |
| `ALREADY_MEMBER` | 409 | Active membership exists |
| `INVITATION_RESEND_COOLDOWN` | 429 | Less than 60 s since the last send (`data.retryAfterSeconds`) |
| `INVITATION_RESEND_LIMIT_REACHED` | 429 | 5 resends already used |
| `RATE_LIMIT_EXCEEDED` | 429 | Route rate limit |

When validation fails, nothing is consumed or created.

## 3. Concurrency guarantees

### Lock order

Every invitation mutation (create, accept, revoke, resend) takes its locks in
the same order:

1. Recipient advisory locks: `pg_advisory_xact_lock` on a 64-bit SHA-256
   key of `(organizationId, email)`, one statement per key, in ascending key
   order. They are released at commit or rollback.
2. Invitation rows (`FOR UPDATE`).
3. Organization row (`FOR SHARE`).
4. Membership rows: the sender's `FOR SHARE`, the recipient's `FOR UPDATE`.

All business checks run inside the transaction after these locks are held:
recipient validation, the sender's active membership, the organization
status and the platform-user status. A concurrent mutation for the same
recipient therefore always sees committed state. Accept, revoke and resend
read the invitation once without a lock to learn its recipient, take the
recipient lock, and then re-read it `FOR UPDATE`.

| Race | Protection |
|---|---|
| Create vs. accept for the same recipient | Recipient advisory lock. Creation waits for the accept to commit, then re-validates and reports `ALREADY_MEMBER`. |
| Overlapping bulk creates (`[a, b]` vs. `[b, a]`) | All recipient locks are taken in global key order before any row is written, so the requests queue instead of deadlocking. |
| Sender suspended or organization disabled after the middleware check | Re-checked inside the transaction (`ORGANIZATION_MEMBERSHIP_NOT_FOUND` 403, `ORGANIZATION_INACTIVE` 403, `PLATFORM_USER_INACTIVE` 403). |
| Two creates for the same recipient | Recipient lock plus in-transaction validation (`ALREADY_INVITED`). The partial unique index `unique_pending_invitation_organization_email` (`WHERE status = 'PENDING'`) is the backstop for writers that do not take the lock. |
| Lapsed PENDING blocking a re-invite | Lapsed rows are set to EXPIRED inside the create transaction, before the insert. |
| Double accept | `SELECT ... FOR UPDATE` on the invitation. The second request sees ACCEPTED and returns `alreadyAccepted: true`. |
| Accept vs. revoke/resend | Same invitation row lock. Accept after a resend fails because the old token hash no longer exists. |
| Accept vs. organization disable | `FOR SHARE` on the organization row during accept. |
| Membership created elsewhere meanwhile | `unique_membership_user_organization` gives `ALREADY_MEMBER`, and the transaction rolls back. |
| Concurrent resends | Row lock plus `lastSentAt` cooldown: exactly one new token and one email. |
| Duplicate or concurrent `USER_REGISTERED` | `processed_events` unique `eventId` with `ON CONFLICT DO NOTHING`. |

## 4. Resend semantics

Resend replaces `tokenHash` and `expiresAt`, increments `resendCount`, sets
`lastSentAt` and writes an `INVITATION_CREATED` outbox event, all in one
transaction. The previous link resolves to `INVITATION_NOT_FOUND` from that
commit on. The `INVITATION_CREATED` event type is reused because the payload is
identical and the notification consumer deduplicates on `eventId`, so no
notification change is needed.

Expired invitations are not resent. The Members page offers **Re-invite**
instead, which creates a new invitation record (terminal states stay terminal).

## 5. Business-policy decisions and open questions

These are deliberate MVP choices. Product should confirm or revise them.

1. **REMOVED membership + new invitation → membership reactivated.** ADR-012
   states that acceptance should "create or reactivate". The invitation is an
   explicit re-admission, sent by an active member and accepted by the
   recipient.
2. **SUSPENDED membership → invitation blocked**, both at creation
   (`MEMBERSHIP_SUSPENDED`) and at acceptance. Who may lift a suspension is
   undecided (no RBAC yet).
3. **Any active member can invite, revoke and resend.** There are no
   invitation permissions yet (RBAC out of scope).
4. **An `ALREADY_MEMBER` acceptance does not consume the invitation.** It stays
   PENDING until it expires or is revoked.
5. **Malformed identity events are skipped, not dead-lettered.** A Workspace
   DLQ is out of scope.
6. **Resend policy:** 60 s cooldown and at most 5 resends per invitation.
7. **Expiry is lazy.** There is no sweeper job. Lapsed rows are reported as
   EXPIRED and persisted on the next create, context or accept.

## 6. Known security limitations

- **Authenticated email ≠ verified email.** Identity issues a session at
  registration without verifying email ownership (`users.emailVerified` is
  never set). Acceptance compares the invited email with the JWT email.
  Possession of the invitation token, which was mailed to that address, is the
  only proof of ownership. Anyone who obtains a token (a forwarded email, a
  shared mailbox, a log or proxy leak) can register the invited address, if it
  is not registered yet, and accept. Recommended fix: require
  `emailVerified = true`, carried as a JWT claim, before acceptance, or verify
  ownership by OTP during invitation registration.
- **Email squatting.** Because registration is unverified, someone can
  pre-register a victim's address. A later invitation then routes the real
  person to "login" for an account they don't control.
- **Plaintext token in the delivery pipeline.** The invitation URL, and with it
  the raw token, is stored in `outbox_events.payload`, the Kafka message and the
  notification `emails.payload`. Token hashing only protects the
  `invitations` table. Tokens are never logged by the services. The
  notification invitation handler logs the recipient email, as it did before.
- **Account enumeration.** `POST /user/check` (public) reveals whether an
  email is registered. It is now rate limited per IP (30 / 15 min) but not
  eliminated.
- **Stale authorization data.** Only registration is projected. Suspensions
  and profile or email changes in Identity do not reach `platform_users` (out
  of scope), so a suspended Identity account can still pass Workspace's
  projection check.
- **Rate limits are atomic.** Workspace and Identity counters use one Lua
  script that runs `INCR` and sets the TTL whenever the key has none. This also
  recovers counters left without a TTL by the earlier INCR-then-EXPIRE code;
  such a counter keeps its count and expires after one window.
- **Rate limits fail closed.** If Redis is unavailable, rate-limited routes
  return 500.
