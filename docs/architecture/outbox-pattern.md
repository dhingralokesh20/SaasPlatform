# Transactional Outbox

## Purpose

The transactional outbox addresses the consistency gap between PostgreSQL business transactions and Kafka event publication.

Without an outbox, a database operation may commit successfully while its associated event fails to publish.

## Solution

Persist business changes and event intent within the same database transaction.

Publish committed events asynchronously through a background worker.

Both Identity and Workspace services implement this pattern.

## Architecture

```mermaid
flowchart TD
    Operation[Business Operation] --> Transaction[PostgreSQL Transaction]
    Transaction --> Data[(Business Records)]
    Transaction --> Outbox[(Outbox Events)]
    Outbox --> Claim[Claim Eligible Events]
    Claim --> Commit[Commit Claim Transaction]
    Commit --> Publish[Publish to Kafka]
    Publish --> Outcome{Publication Outcome}
    Outcome -->|Success| Complete[COMPLETED]
    Outcome -->|Failure| Retry[FAILED]
    Retry -->|Retry Due| Claim
    Retry -->|Budget Exhausted| Terminal[Terminal Failure]
```

## Outbox Event Model

| Field | Purpose |
|---|---|
| id | Internal record identifier |
| eventId | Stable published event identifier |
| eventType | Business event classification |
| aggregateType | Associated domain entity type |
| aggregateId | Associated entity identifier |
| payload | Event data |
| status | Processing state |
| retryCount | Unsuccessful or unresolved attempts |
| nextRetryAt | Next eligible retry time |
| processingStartedAt | Claim timestamp and fencing token |
| lastError | Failure information |
| processedAt | Successful completion timestamp |

## Event Lifecycle

```mermaid
stateDiagram-v2
    [*] --> PENDING
    PENDING --> PROCESSING: Claim
    PROCESSING --> COMPLETED: Publish acknowledged and recorded
    PROCESSING --> FAILED: Publish failure or stale recovery
    FAILED --> PROCESSING: Retry due
    COMPLETED --> [*]
```

FAILED records with no nextRetryAt are not selected for further automatic processing.

## Worker Execution

Each outbox worker polls at five-second intervals.

During a processing cycle:

1. Recover stale processing claims.
2. Select up to 100 eligible events.
3. Lock and claim selected records within a transaction.
4. Commit the claim transaction.
5. Renew individual claims before publication.
6. Publish events to Kafka.
7. Record completion or failure.

A local execution guard prevents overlapping polling cycles within the same worker process.

## Concurrent Claiming

PostgreSQL row-level locking with FOR UPDATE SKIP LOCKED allows concurrent workers to select different records.

Kafka publication is performed outside the claim transaction to avoid holding locks during network operations.

## Retry Policy

Failed publication attempts use persistent exponential backoff.

| Retry | Delay |
|---|---|
| 1 | 5 seconds |
| 2 | 10 seconds |
| 3 | 20 seconds |
| 4 | 40 seconds |
| 5 | 80 seconds |

The policy permits one initial attempt and five retries.

The sixth unsuccessful or unresolved attempt results in terminal failure.

Retry state is updated atomically in PostgreSQL.

## Stale-Claim Recovery

PROCESSING events whose claims are older than 30 minutes are eligible for recovery.

Recovery returns abandoned events to the retry lifecycle rather than publishing them directly.

Legacy records without processingStartedAt use updatedAt as a fallback.

## Claim Fencing

Claim timestamps are used to prevent stale workers from updating records owned by another worker.

Completion and failure updates require the expected claim token.

Claim renewal occurs immediately before publishing an individual event.

Fencing protects database state but cannot prevent all duplicate Kafka publications.

## Failure Scenarios

### Worker Crash Before Publication

The claimed event remains PROCESSING until stale recovery schedules another attempt.

### Kafka Publication Failure

The event is marked FAILED and a retry timestamp is recorded.

### Kafka Accepts the Event but Database Completion Fails

The event may remain PROCESSING and later be published again.

Consumers must handle the same eventId more than once.

## Delivery Guarantees

The outbox provides atomic persistence of business changes and event intent.

It supports retry-based, at-least-once publication semantics.

It does not guarantee exactly-once publication or eventual success after retry exhaustion.

## Operational Improvements

- Monitor pending-event age and backlog size.
- Alert on terminal failures.
- Provide controlled replay and reconciliation.
- Archive completed events.
- Introduce retry jitter.
- Consider CDC-based relay at higher event volumes.

## References

- [Event-Driven Architecture](event-driven-architecture.md)
- [Architecture Decision Records](../adrs/)