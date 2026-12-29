
# Notification Service — Durable Retry & Dead Letter Queue

## 1. Overview

- Project: WorkSphere
- Service: Notification Service
- Validation date: 29 December 2026
- Implementation status: Complete
- Core E2E scenarios: 10/10 passed
- Environment: Local Docker-based development environment

The Notification Service implements PostgreSQL-backed durable event retries and asynchronous Dead Letter Queue (DLQ) publication through Kafka.

The implementation is designed to prevent event loss during processing failures, support recovery after application crashes, and provide controlled retry execution without introducing additional Kafka retry topics.

## 2. Architecture

The following components participate in the notification lifecycle:

- Identity Service
- Workspace Service
- Kafka
- Notification Service
- PostgreSQL
- Retry workers
- DLQ workers
- Email worker

### Event processing flow

```mermaid
flowchart TD
    A[Identity / Workspace Service] --> B[Kafka Source Topic]
    B --> C[Notification Consumer]
    C --> D{Event Processing}

    D -->|Success| E[Email Job]
    E --> F[Email Worker]
    F --> G[Email Delivery]

    D -->|Transient Failure| H[Durable Retry Job]
    D -->|Permanent Failure| K[DLQ_PENDING]

    H --> I[Retry Worker]
    I -->|Success| E
    I -->|Retryable Failure| H
    I -->|Permanent Failure or Exhaustion| K

    K --> L[DLQ Worker]
    L --> M{Kafka Publication}
    M -->|Failure| K
    M -->|Acknowledged| N[DEAD_LETTERED]
```

## 3. Design Decisions

### 3.1 PostgreSQL-backed retries

Retry scheduling is managed using PostgreSQL instead of dedicated Kafka retry topics.

Benefits:

- Durable retry scheduling.
- Explicit job lifecycle.
- Queryable processing state.
- Support for delayed execution.
- Recovery after application restarts.
- Concurrent processing through row-level locking.
- Reduced Kafka topic management overhead.

Trade-off:

PostgreSQL becomes an additional dependency for failed event processing.

If persistence fails, the source event must remain unacknowledged so that Kafka can redeliver it.

### 3.2 Failure classification

Failures are classified into two categories.

#### Permanent failures

Examples:

- null_value
- malformed_json
- invalid_event
- unsupported_route

Permanent failures bypass the retry cycle and move directly to DLQ_PENDING.

#### Transient failures

Other processing exceptions are treated as retryable.

These failures are persisted and scheduled for subsequent processing attempts.

### 3.3 Retry policy

Maximum processing attempts: 4

| Attempt | Delay before execution |
|---|---|
| Initial processing | Immediate |
| Retry 1 | 5 seconds |
| Retry 2 | 15 seconds |
| Retry 3 | 45 seconds |

The attempt counter includes the initial processing attempt.

When all attempts are exhausted, the job transitions to DLQ_PENDING with failureCategory set to RETRY_EXHAUSTED.

A permanent failure during retry processing immediately terminates further retries.

### 3.4 Separate DLQ publication lifecycle

DLQ publication is performed independently of event processing.

If DLQ publication fails:

- The job returns to DLQ_PENDING.
- The publication retry is scheduled after 30 seconds.
- The original event-processing attempt count remains unchanged.

The DEAD_LETTERED status is assigned only after Kafka acknowledges publication and the database completion operation succeeds.

## 4. Persistence Model

Retry and DLQ jobs share the notification_retry_jobs table.

| Column | Purpose |
|---|---|
| id | Unique job identifier |
| consumerGroup | Consumer ownership boundary |
| sourceTopic | Original Kafka topic |
| sourcePartition | Original partition |
| sourceOffset | Original offset |
| originalMessage | Serialized original Kafka message |
| status | Current lifecycle state |
| attempts | Persisted processing attempt count |
| nextAttemptAt | Scheduled execution time |
| lockedUntil | Worker lease expiration |
| claimToken | Worker ownership token |
| lastErrorCode | Most recent processing error |
| failureCategory | Terminal failure classification |
| completedAt | Terminal completion timestamp |
| createdAt | Record creation time |
| updatedAt | Last update time |

### Job identity

A failed source event is identified by:

    consumerGroup + sourceTopic + sourcePartition + sourceOffset

Job creation uses findOrCreate with these source coordinates to prevent duplicate retry jobs during Kafka redelivery.

### Original message preservation

The original Kafka message is serialized with its source metadata.

Message keys and values are represented using Base64 where applicable, allowing malformed JSON and arbitrary message bytes to be preserved safely inside a JSON envelope.

Base64 is encoding, not encryption.

## 5. Job Lifecycle

```mermaid
stateDiagram-v2
    [*] --> PENDING: Transient failure
    [*] --> DLQ_PENDING: Permanent failure

    PENDING --> PROCESSING: Worker claims job
    PROCESSING --> PENDING: Retryable failure
    PROCESSING --> COMPLETED: Success

    PROCESSING --> DLQ_PENDING: Permanent failure
    PROCESSING --> DLQ_PENDING: Retry exhaustion

    PROCESSING --> PROCESSING: Expired lease reclaimed

    DLQ_PENDING --> DLQ_PROCESSING: Worker claims job
    DLQ_PROCESSING --> DLQ_PENDING: Publication failure
    DLQ_PROCESSING --> DLQ_PROCESSING: Expired lease reclaimed
    DLQ_PROCESSING --> DEAD_LETTERED: Kafka ACK and DB completion

    COMPLETED --> [*]
    DEAD_LETTERED --> [*]
```

| Status | Description |
|---|---|
| PENDING | Waiting for scheduled retry |
| PROCESSING | Claimed by a retry worker |
| COMPLETED | Retry processing succeeded |
| DLQ_PENDING | Waiting for DLQ publication |
| DLQ_PROCESSING | Claimed by a DLQ worker |
| DEAD_LETTERED | DLQ publication acknowledged and completion persisted |

## 6. Concurrency and Crash Recovery

### 6.1 Worker configuration

| Configuration | Value |
|---|---|
| Poll interval | 2 seconds |
| Worker error delay | 5 seconds |
| Batch size | 5 |
| Job lease | 60 seconds |
| DLQ publication retry delay | 30 seconds |

Independent retry and DLQ workers exist for Identity and Workspace events.

### 6.2 Concurrent job claiming

Workers acquire eligible jobs using PostgreSQL transactions with:

    FOR UPDATE SKIP LOCKED

This allows concurrent workers to claim different jobs without waiting for rows already locked by another transaction.

### 6.3 Lease-based ownership

Each claimed job receives:

- A lease expiration timestamp.
- A unique claim token.

If a worker crashes, the persisted job remains in its processing state.

After lease expiry, another execution can reclaim the job and assign a new token.

Lease expiry makes the job eligible for reclamation; it does not automatically modify its database state.

### 6.4 Fencing

Completion, failure and release operations validate:

- Job ID.
- Consumer group.
- Expected processing status.
- Claim token.
- Active lease.

A stale worker cannot update a job after ownership has been transferred to another worker.

Fencing protects database state transitions. It does not prevent external side effects that have already occurred.

## 7. Kafka Delivery Semantics

### 7.1 Source offset management

When event processing succeeds, the consumer handler returns successfully.

When event processing fails, the handler must durably persist the failure before returning successfully.

If persistence fails:

- The exception propagates to KafkaJS.
- The failed message remains uncommitted.
- KafkaJS can retry or restart the consumer.
- The event can be redelivered from its committed source offset.

### 7.2 DLQ publication

Kafka publication uses:

    acks: -1

Acknowledgement is required before completing the DLQ job.

A deterministic DLQ identifier is generated from the original source coordinates:

    consumerGroup:sourceTopic:sourcePartition:sourceOffset

The identifier is also used as the Kafka message key.

### 7.3 At-least-once publication

Kafka publication and PostgreSQL completion are independent operations.

An application crash between these operations can result in duplicate DLQ publication after recovery.

This is an intentional at-least-once delivery design.

The deterministic DLQ identifier enables downstream deduplication, but does not itself guarantee exactly-once processing.

## 8. Kafka Configuration

The development environment contains three Kafka brokers.

| Topic | Partitions | Replication factor | Minimum ISR |
|---|---:|---:|---:|
| identity.events | 3 | 3 | 2 |
| workspace.events | 3 | 3 | 2 |
| identity.events.notification.dlq | 3 | 3 | 2 |
| workspace.events.notification.dlq | 3 | 3 | 2 |

Consumer groups:

- notification-identity-service
- notification-workspace-service

Both consumer groups were observed with all three respective source partitions assigned.

The kafka-init container provisions the required topics and exits successfully after initialization.

## 9. Implementation Reference

All paths below are relative to apps/notification-service/src.

| File | Responsibility |
|---|---|
| server.ts | Service bootstrap and worker initialization |
| consumers/identity.consumer.ts | Identity Kafka consumption |
| consumers/workspace.consumer.ts | Workspace Kafka consumption |
| consumers/eventMessage.ts | Parsing, validation and processing boundary |
| router/identityEvent.router.ts | Identity event routing |
| router/workspaceEvent.router.ts | Workspace event routing |
| kafka/retry.handler.ts | Source failure handling and durable persistence |
| kafka/retry.repository.ts | Retry and DLQ state transitions |
| kafka/retry.serializer.ts | Original Kafka message serialization |
| kafka/retry.types.ts | Retry policy and shared types |
| kafka/retry.worker.ts | Scheduled retry execution |
| kafka/dlq.worker.ts | Durable DLQ publication execution |
| kafka/dlq.publisher.ts | DLQ envelope construction and publication |
| kafka/kafka.producer.ts | Kafka producer lifecycle |
| kafka/notification-workers.ts | Worker initialization and orchestration |
| kafka/worker.runner.ts | Polling worker execution lifecycle |
| kafka/worker.config.ts | Domain-specific worker configuration |
| db/models/notification-retry-job.model.ts | Persistence model and statuses |

## 10. End-to-End Validation

Validation was performed using actual Kafka brokers, PostgreSQL, Docker containers and Notification Service workers.

Selected temporary fault injections were used to reproduce failures at specific execution boundaries.

### Summary

| ID | Scenario | Result |
|---|---|---|
| E2E-01 | Successful OTP notification | PASS |
| E2E-02 | Direct permanent failure and DLQ | PASS |
| E2E-03 | Transient failure and successful recovery | PASS |
| E2E-04 | Retry exhaustion | PASS |
| E2E-05 | Permanent failure during retry | PASS |
| E2E-06 | Worker crash, lease recovery and fencing coverage | PASS |
| E2E-07 | DLQ producer unavailability | PASS |
| E2E-08 | Crash after Kafka acknowledgement | PASS |
| E2E-09 | Retry persistence failure and offset safety | PASS |
| E2E-10 | Service restart with pending retry jobs | PASS |

### E2E-01 — Happy Path

A real OTP_REQUESTED event was generated through the application.

Observed:

- Kafka event consumed.
- OTP handler executed.
- Email job persisted.
- Email worker completed delivery.
- Email status SENT.
- Email receipt confirmed.
- No retry or DLQ job created.
- Kafka consumer offset committed.

Observed event receipt to email-send duration: approximately 8.3 seconds.

### E2E-02 — Direct Permanent Failure

Malformed JSON was published to identity.events.

Observed:

- Failure classified as PERMANENT.
- Error code malformed_json.
- Event persisted for DLQ publication.
- Terminal status DEAD_LETTERED.
- Processing attempt count 1.
- Original payload preserved.
- Actual Kafka DLQ record verified.
- Source consumer lag returned to zero.

### E2E-03 — Transient Failure and Recovery

A temporary processing exception was injected before email job creation.

Observed lifecycle:

    PENDING → PROCESSING → COMPLETED

Observed:

- Initial failure persisted.
- Retry executed after the configured backoff.
- Processing succeeded.
- Attempts increased to 2.
- Email job reached SENT.
- No additional DLQ record created.
- Source consumer lag returned to zero.

Observed failure-to-recovery duration: approximately 5.7 seconds.

### E2E-04 — Retry Exhaustion

A persistent transient processing exception was injected.

Observed retry intervals:

| Retry | Configured delay | Observed interval |
|---|---:|---:|
| Retry 1 | 5 seconds | 5.309 seconds |
| Retry 2 | 15 seconds | 16.091 seconds |
| Retry 3 | 45 seconds | 46.135 seconds |

Final results:

- Status DEAD_LETTERED.
- Attempts 4.
- Failure category RETRY_EXHAUSTED.
- Error code processing_error.
- Kafka DLQ record verified.
- Source consumer lag zero.
- Original encrypted OTP envelope preserved.

Total initial processing to DLQ worker completion: approximately 69.5 seconds.

### E2E-05 — Permanent Failure During Retry

The first processing attempt failed with a transient exception.

The first retry failed permanently.

Observed:

- Initial state PENDING.
- Transition to DLQ_PENDING after the first retry.
- Remaining retries skipped.
- Attempts 2.
- Failure category PERMANENT.
- Error code invalid_event.
- Terminal status DEAD_LETTERED.
- Actual Kafka DLQ record verified.

Failure-to-DLQ-worker completion: approximately 7.7 seconds.

### E2E-06 — Worker Crash and Lease Recovery

The Node.js process was deliberately terminated after a retry job had been claimed.

Observed:

- Job remained in PROCESSING.
- Original claim token remained persisted.
- Lease expired while the application was unavailable.
- Restarted worker reclaimed the expired job.
- Subsequent processing completed successfully.
- Email delivery succeeded.

An additional transient failure occurred because the temporary in-memory fault injection was reset during restart. This was a test artifact, not a failure of lease recovery.

The crashed execution did not increment the persisted attempt counter because its outcome had not been committed.

Additional PostgreSQL integration coverage includes:

- Prevention of premature lease reclamation.
- New claim token assignment after expiry.
- Duplicate claim prevention.
- SKIP LOCKED behaviour.
- Rejection of stale completion and failure transitions.
- DLQ lease recovery and ownership validation.

Repository-level fencing tests are complementary to the observed runtime crash-recovery test.

### E2E-07 — DLQ Producer Unavailability

The Notification Service's Kafka producer was disconnected during DLQ publication and subsequently reconnected.

Observed:

- Initial publication failed.
- Job safely returned to DLQ_PENDING.
- No false terminal acknowledgement.
- Publication retry succeeded after approximately 30.2 seconds.
- Attempt count remained 1.
- Final status DEAD_LETTERED.
- Actual Kafka record independently verified.

This validates producer-level unavailability and recovery rather than a complete Kafka cluster outage.

### E2E-08 — Crash After Kafka Acknowledgement

The process was terminated after Kafka acknowledged DLQ publication but before PostgreSQL completion.

Before recovery:

- Kafka contained the DLQ message.
- PostgreSQL retained DLQ_PROCESSING status.

After restart and expired lease reclamation:

- The worker republished the DLQ message.
- Both Kafka records contained the same deterministic DLQ ID.
- Both records preserved the same original payload.
- Destination offsets were different.
- Processing attempt count remained unchanged.
- PostgreSQL reached DEAD_LETTERED.

Observed duplicate records:

| Property | Initial publication | Recovery publication |
|---|---|---|
| DLQ partition | 2 | 2 |
| DLQ offset | 0 | 1 |
| Original source partition | 2 | 2 |
| Original source offset | 2 | 2 |
| Processing attempts | 1 | 1 |

This demonstrates the Kafka–PostgreSQL atomicity gap and the resulting at-least-once publication semantics.

The failure timestamp differed between publications. A stable original failure timestamp and a separate publication timestamp would provide clearer audit semantics.

### E2E-09 — Database Persistence Failure

A temporary exception was injected at the retry repository persistence boundary.

Observed source offsets:

| Metric | Before failure | During failure | After recovery |
|---|---:|---:|---:|
| Committed offset | 3 | 3 | 4 |
| Log-end offset | 3 | 4 | 4 |
| Consumer lag | 0 | 1 | 0 |

Additional observations:

- No job existed while persistence was failing.
- KafkaJS retried the same source event.
- Its internal retry limit was exceeded.
- KafkaJS restarted the consumer automatically.
- The same event was redelivered.
- After removing the injected exception, exactly one durable job was created.
- The job reached DEAD_LETTERED.
- Actual DLQ publication was verified.
- No manual offset reset or source event republication was required.

The test verifies offset safety under a simulated repository persistence exception, not a complete PostgreSQL outage.

### E2E-10 — Service Restart With Pending Jobs

A transient failure was generated and the initial retry delay was temporarily extended to 120 seconds.

The Notification Service was stopped while the retry job remained PENDING.

Observed:

- Pending retry job survived service downtime.
- Source Kafka offset had already been committed.
- Consumer group temporarily had no active members.
- Source consumer lag remained zero.
- Original retry schedule was retained.
- Restarted worker successfully executed the persisted job.
- Terminal status COMPLETED.
- Attempts increased from 1 to 2.

Recovery was driven by PostgreSQL rather than redelivery of the original Kafka event.

## 11. Verification Commands

### Container status

```powershell
docker compose ps -a
```

### Notification Service logs

```powershell
docker logs -f --tail=30 worksphere-notification
```

### Identity consumer group offsets

```powershell
docker exec worksphere-kafka-1 /opt/kafka/bin/kafka-consumer-groups.sh --bootstrap-server kafka-1:9092 --describe --group notification-identity-service
```

### Inspect retained DLQ records

```powershell
docker exec worksphere-kafka-1 /opt/kafka/bin/kafka-console-consumer.sh --bootstrap-server kafka-1:9092 --topic identity.events.notification.dlq --from-beginning --max-messages 10 --timeout-ms 15000 --formatter-property print.key=true --formatter-property print.partition=true --formatter-property print.offset=true
```

Consuming DLQ records for inspection does not delete them or advance the source Notification Service consumer group's offsets.

### Inspect retry jobs

```sql
SELECT
    id,
    "consumerGroup",
    "sourceTopic",
    "sourcePartition",
    "sourceOffset",
    status,
    attempts,
    "failureCategory",
    "lastErrorCode",
    "nextAttemptAt",
    "claimToken",
    "lockedUntil",
    "completedAt"
FROM notification_retry_jobs
ORDER BY "createdAt" DESC;
```

### Find unfinished jobs

```sql
SELECT
    id,
    status,
    attempts,
    "nextAttemptAt",
    "lockedUntil"
FROM notification_retry_jobs
WHERE status IN (
    'PENDING',
    'PROCESSING',
    'DLQ_PENDING',
    'DLQ_PROCESSING'
);
```

### Detect expired worker leases

```sql
SELECT
    id,
    status,
    "claimToken",
    "lockedUntil"
FROM notification_retry_jobs
WHERE status IN ('PROCESSING', 'DLQ_PROCESSING')
  AND "lockedUntil" <= NOW();
```

### PostgreSQL integration tests

```powershell
npm run test:integration -w @apps/notification-service
```

The integration suite restricts execution to the dedicated notification_service_test database.

## 12. Reliability Guarantees and Limitations

### Validated behaviour

- Durable retry persistence.
- Transient and permanent failure classification.
- Scheduled backoff.
- Retry exhaustion handling.
- Early termination on permanent failure.
- Lease-based crash recovery.
- Database-level worker ownership validation.
- Source offset protection during persistence failures.
- Recovery of pending jobs after service downtime.
- At-least-once DLQ publication.
- Deterministic DLQ identifiers.
- Preservation of original Kafka message contents.

### Known limitations and future improvements

1. Full Kafka broker outage and replication failure testing remains separate from producer-level fault injection.

2. Complete PostgreSQL outage testing remains separate from repository-level persistence fault injection.

3. Downstream DLQ deduplication and controlled replay are not implemented or demonstrated by this validation.

4. The original failure timestamp should be distinguished from subsequent DLQ publication timestamps.

5. Development process crashes under nodemon require a file change or manual restart. Production process supervision must be configured independently.

6. Fixed-duration leases require appropriate sizing for processing and publication duration. Fencing protects state transitions but does not eliminate duplicate external side effects.

7. Production-scale concurrency, throughput and sustained failure testing are outside this validation.

8. The recorded runtime E2E scenarios exercised the Identity event pipeline. Workspace-specific notification workflows require their own functional E2E coverage.

9. DLQ retention, access control and sensitive payload handling should be reviewed during the security audit.

10. Obsolete Kafka retry-topic implementation references should be reviewed separately before removal.

## 13. Conclusion

The Notification Service's durable retry and DLQ processing lifecycle has been implemented and validated across ten failure and recovery scenarios.

The implementation prioritizes durable processing and recoverability over exactly-once publication.

Testing demonstrated that failed events remain recoverable across processing exceptions, application crashes, producer unavailability and persistence failures.

The feature is considered complete for the current development milestone, with production hardening and broader infrastructure testing treated as separate follow-up work.
