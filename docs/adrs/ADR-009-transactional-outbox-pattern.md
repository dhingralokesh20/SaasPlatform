# ADR-009: Use Transactional Outbox for Reliable Event Publishing

## Status

Accepted

## Context

WorkSphere uses Kafka for asynchronous communication between independently deployed services.

Certain business operations require both a database change and the publication of a domain event.

Examples include:

- Password reset requests.
- OTP generation.
- Organization creation and updates.
- Organization invitations.

Directly updating PostgreSQL and publishing to Kafka introduces a dual-write problem.

If the database transaction succeeds but Kafka publishing fails, the business operation is persisted while the corresponding event may be lost.

Conversely, publishing an event before committing the database transaction could result in consumers processing an event for a business operation that was subsequently rolled back.

PostgreSQL and Kafka do not participate in a common application-level atomic transaction.

## Decision

Use the Transactional Outbox Pattern in Identity Service and Workspace Service.

Business changes and their corresponding outbox events are persisted within the same PostgreSQL transaction.

A background worker subsequently publishes committed outbox events to Kafka.

The implementation uses a polling-based outbox relay with persistent retry scheduling, concurrent event claiming and stale-claim recovery.

## Alternatives

### 1. Direct Kafka Publishing

Publish events directly from the application after updating the database.

Advantages:

- Simple implementation.
- Lower event publishing latency.

Disadvantages:

- Database and Kafka operations are not atomic.
- Events may be lost after a successful database commit.
- Request processing becomes dependent on Kafka availability.

### 2. Distributed Transactions

Coordinate database operations and event publication through a distributed transaction mechanism.

Disadvantages:

- Increased operational complexity.
- Tight coupling between infrastructure components.
- Requires compatible transaction participants.

Kafka transactions alone cannot make an independent PostgreSQL transaction atomic with Kafka publication.

### 3. Change Data Capture (CDC)

Use PostgreSQL WAL-based change capture, with a tool such as Debezium, to publish committed outbox records.

Advantages:

- Reduced application-level polling.
- Potentially lower publication latency.
- Better suitability for high event volumes.

Disadvantages:

- Additional infrastructure.
- Increased operational and monitoring complexity.

### 4. Transactional Outbox with Polling

Persist events in PostgreSQL and publish them using a background worker.

Advantages:

- Atomic persistence of business changes and event intent.
- Independent recovery from Kafka failures.
- Durable retry state.
- No additional CDC infrastructure.

Disadvantages:

- Additional database writes and polling.
- Eventual consistency.
- Potential duplicate event publication.

This approach is selected for the current architecture.

## Implementation

### 1. Atomic Event Creation

The application creates the business record and the corresponding outbox event using the same database transaction.

Both operations are committed together.

If either operation fails, both are rolled back.

Each outbox event contains:

- `eventId`
- `eventType`
- `aggregateType`
- `aggregateId`
- `payload`
- `status`
- `retryCount`
- `nextRetryAt`
- `processingStartedAt`
- `lastError`
- Processing and creation timestamps.

The event identifier remains unchanged across publishing attempts.

### 2. Background Publishing

Each service runs an outbox worker at five-second intervals.

The worker:

1. Recovers stale processing events.
2. Selects up to 100 eligible events.
3. Claims them within a database transaction.
4. Commits the claim transaction.
5. Publishes events to Kafka outside the database transaction.
6. Updates their processing status.

Identity Service publishes to `identity.events`.

Workspace Service publishes to `workspace.events`.

Kafka messages use the aggregate identifier as the message key, falling back to the event identifier when necessary.

### 3. Concurrent Event Claiming

Multiple service instances may execute outbox workers concurrently.

PostgreSQL row-level locking with `FOR UPDATE SKIP LOCKED` allows workers to claim different events without waiting for rows already locked by another worker.

Events are marked as `PROCESSING` before the claim transaction is committed.

The database transaction is not held open during Kafka network operations.

### 4. Event Lifecycle

- `PENDING`: Event has been persisted but not yet claimed.
- `PROCESSING`: Event has been claimed by a worker.
- `COMPLETED`: Kafka publication succeeded and completion was recorded.
- `FAILED`: Publication failed or an abandoned claim was recovered.

A failed event may transition back to `PROCESSING` when its retry becomes due.

A failed event with no scheduled retry is considered terminal.

### 5. Persistent Retry Scheduling

Publishing failures use bounded exponential backoff.

The retry policy allows one initial attempt and up to five retries.

Retry delays:

- First retry: 5 seconds.
- Second retry: 10 seconds.
- Third retry: 20 seconds.
- Fourth retry: 40 seconds.
- Fifth retry: 80 seconds.

The configured maximum backoff is 15 minutes, although the current retry budget does not reach that limit.

The sixth unsuccessful or unresolved attempt results in terminal failure.

The failure status, retry count, error and next retry timestamp are updated atomically in PostgreSQL.

Retry state survives application restarts.

### 6. Stale-Claim Recovery

A worker may terminate after claiming an event but before recording its outcome.

Without recovery, the event could remain permanently in the `PROCESSING` state.

The outbox worker identifies processing claims older than 30 minutes and returns them to the retry lifecycle.

For legacy records without a claim timestamp, `updatedAt` is used as a fallback.

Recovered events consume the existing retry budget and are not published directly by the recovery process.

### 7. Claim Fencing

A worker may resume execution after its original claim has been recovered by another worker.

To prevent stale workers from overwriting newer processing state, `processingStartedAt` acts as a claim token.

The worker renews its claim immediately before publishing.

Completion and failure updates are conditional on the worker still holding the expected claim token.

This prevents stale workers from modifying another worker's claim, but does not eliminate the possibility of duplicate Kafka publication.

## Delivery Semantics

The outbox provides durable event intent and retry-based, at-least-once publication semantics.

Exactly-once delivery is not guaranteed.

For example:

1. A worker publishes an event successfully to Kafka.
2. The worker terminates before marking the event as completed.
3. Stale-claim recovery schedules another attempt.
4. The same event may be published again.

Consumers must therefore implement idempotent processing using the stable `eventId`.

Terminally failed events also require operational intervention if publication must eventually succeed.

## Consequences

### Benefits

- Eliminates the application-level dual-write gap between business records and event intent.
- Reduces coupling between request processing and Kafka availability.
- Supports concurrent workers.
- Preserves retry state across application restarts.
- Recovers abandoned processing claims.
- Prevents stale workers from overwriting newer claims.

### Trade-offs

- Additional database storage and write operations.
- Eventual consistency between services.
- Publication latency introduced by polling.
- Duplicate event publication remains possible.
- Strict event ordering is not guaranteed across concurrent workers and retries.
- Failed events require monitoring and recovery procedures.

## Future Improvements

- Outbox backlog and publication latency monitoring.
- Alerts for terminally failed events.
- Controlled administrative replay.
- Retention and archival of completed events.
- Shared outbox implementation across services.
- Jitter in retry scheduling.
- Bounded parallel publishing.
- Aggregate-level ordering where required.
- CDC-based publishing if polling becomes a scalability bottleneck.