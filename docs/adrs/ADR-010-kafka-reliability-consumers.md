# ADR-010: Idempotent Kafka Consumers and Failure Handling

## Status

Accepted — Partially Implemented

## Context

WorkSphere uses Kafka to communicate domain events between independently deployed services.

Kafka consumers may receive the same event multiple times due to:

- Consumer restarts.
- Consumer group rebalancing.
- Failures before offset commits.
- Duplicate publication by outbox workers.

Consumers may also encounter transient infrastructure failures or permanently invalid messages.

Without appropriate failure handling, duplicate events can produce repeated side effects, while invalid messages can repeatedly interrupt consumer processing.

## Decision

Design event consumers around at-least-once delivery semantics.

Use:

- Stable event identifiers for idempotent processing.
- Shared event schema validation.
- Explicit classification of transient and permanent failures.
- Bounded retries.
- Dead-letter queues for events that cannot be processed successfully.
- Durable email records to separate event consumption from external email delivery.

## Alternatives

### 1. Assume Exactly-Once Delivery

Treat every received event as unique.

This simplifies application logic but can produce duplicate side effects when events are redelivered.

Kafka transactions alone cannot guarantee exactly-once execution of external operations such as database writes and email delivery.

### 2. Retry Within the Consumer

Retry failed operations directly while processing the original Kafka message.

This is relatively simple but may block subsequent messages in the same partition during prolonged failures.

### 3. Retry Topics and Dead-Letter Queues

Move failed events to dedicated retry topics and eventually to a dead-letter queue.

This separates failed events from normal consumption but increases infrastructure and operational complexity.

### 4. Database-Backed Retry Scheduling

Persist failed processing attempts as durable database records and process them through background workers.

This provides greater control over scheduling, concurrency and recovery but requires additional database operations.

WorkSphere uses database-enforced idempotency and has implementations for both topic-based retry handling and database-backed retry/DLQ processing. The complete runtime integration remains unfinished.

## Implementation

### Event Validation

Consumers validate incoming events against shared event contracts before routing them to domain-specific handlers.

Invalid JSON, invalid event schemas, null message values and unsupported routes are classified as permanent errors.

Other processing failures are treated as potentially transient.

### Idempotent Email Creation

Notification Service associates every queued email with the originating event's stable `eventId`.

The database enforces uniqueness on this identifier.

When a duplicate event arrives:

1. Check whether an email already exists for the event.
2. Return the existing record when found.
3. Otherwise, attempt to create the email.
4. If concurrent consumers encounter an event ID uniqueness conflict, retrieve the record created by the successful consumer.

Only conflicts involving the event ID constraint are treated as successful duplicate processing.

Other database errors are propagated.

### Separation of Consumption and Delivery

Kafka consumers create durable email records rather than sending emails directly.

A background email worker retrieves pending records, renders their templates and invokes the configured email provider.

This separates Kafka consumption from external provider latency and availability.

### Consumer Startup Recovery

The Identity and Workspace notification consumers retry failed startup operations using increasing delays:

- 1 second.
- 2 seconds.
- 5 seconds.
- 10 seconds.
- 30 seconds.

Subsequent startup retries remain capped at 30 seconds.

### Proposed Message Retry Lifecycle

The implemented retry-topic components define the following policy:

- Initial processing attempt.
- First retry after 5 seconds.
- Second retry after 15 seconds.
- Third retry after 45 seconds.
- Dead-letter publication after the final unsuccessful attempt.

Permanent failures are eligible for immediate dead-letter publication.

Retry envelopes preserve the original Kafka message, source topic, partition, offset, attempt number and failure metadata.

Retry consumers use the scheduled attempt timestamp to determine when processing may resume.

### Durable Retry and DLQ Jobs

Database-backed retry and DLQ repository components support:

- Persistent processing state.
- Scheduled attempts.
- Concurrent claiming using row-level locks and SKIP LOCKED.
- Time-limited worker leases.
- Claim tokens to prevent stale workers from overwriting newer state.
- Recovery of expired claims.
- Separate DLQ publication and completion handling.

These components exist in the repository but are not yet integrated into the active notification processing pipeline.

## Delivery Guarantees

The database uniqueness constraint prevents duplicate email records for the same event identifier.

However, this does not guarantee that an email is sent exactly once.

An email provider may accept a request before the worker successfully records the delivery result.

Provider-side idempotency and safe email-worker claim recovery require additional implementation.

## Consequences

### Benefits

- Duplicate events do not create duplicate email records.
- Incoming events are validated consistently.
- Email delivery is decoupled from Kafka consumption.
- Failure classification supports differentiated recovery strategies.
- Durable retry components establish a foundation for reliable failure handling.

### Trade-offs

- Additional database writes and storage.
- More complicated event processing architecture.
- Potential event reordering during retries.
- Possible duplicate external side effects.
- Operational monitoring and replay mechanisms are required.

## Current Limitations

- Active source consumers still use the existing event handler that logs and propagates processing failures.
- Retry consumers and DLQ workers are not started by the notification service bootstrap.
- The final choice and integration of retry-topic versus database-backed scheduling remain incomplete.
- Email worker claiming is not protected against concurrent processing.
- Failed and abandoned email delivery attempts do not have a complete recovery lifecycle.

## Future Improvements

- Integrate retry-aware source consumers.
- Finalize the durable retry processing architecture.
- Implement safe email claiming and stale-claim recovery.
- Support provider idempotency keys where available.
- Introduce processing metrics, failure alerts and controlled DLQ replay.
- Verify failure recovery against real PostgreSQL and Kafka instances.