# Event-Driven Architecture

## Overview

WorkSphere uses Apache Kafka for asynchronous communication between backend services.

Domain events communicate business changes without requiring the producing service to synchronously execute downstream operations.

The architecture combines:

- Transactional outbox.
- Domain-oriented Kafka topics.
- Shared event contracts.
- Event validation.
- Idempotent notification persistence.
- Background processing.

## Kafka Infrastructure

The local development environment defines three Kafka nodes operating in KRaft mode.

Each node performs broker and controller responsibilities.

Configured cluster defaults include:

| Configuration | Value |
|---|---|
| Broker/controller nodes | 3 |
| Default topic replication factor | 3 |
| Minimum in-sync replicas | 2 |
| Producer acknowledgements | All in-sync replicas |

These are local cluster configurations, not guarantees of production availability.

## Event Publishing Flow

```mermaid
flowchart TD
    BusinessOperation --> Transaction[PostgreSQL Transaction]
    Transaction --> BusinessData[(Business Data)]
    Transaction --> Outbox[(Outbox Events)]
    Outbox --> Worker[Outbox Worker]
    Worker --> Kafka[Kafka]
    Kafka --> Consumer[Notification Consumer]
    Consumer --> Validation[Shared Event Schema Validation]
    Validation --> Handler[Domain Event Handler]
    Handler --> EmailQueue[(Email Queue)]
```

Business records and their corresponding event intent are persisted atomically.

Kafka publication occurs asynchronously after transaction completion.

## Topic Strategy

Topics are organized around producing service domains.

| Topic | Producer | Current Consumer |
|---|---|---|
| identity.events | Identity Service | Notification Service |
| workspace.events | Workspace Service | Notification Service |

Events are distinguished through their event type rather than requiring a dedicated topic for every business operation.

## Event Envelope

Each event contains:

- eventId
- eventType
- aggregateType
- aggregateId
- schemaVersion
- source
- publishedAt
- payload

The event identifier remains stable across outbox publication attempts.

The current publisher populates publishedAt using the persisted event creation timestamp.

## Message Partitioning

Kafka messages use aggregateId as their partition key when available, otherwise eventId.

This helps group related events into the same partition.

However, the current architecture does not guarantee strict end-to-end aggregate ordering across concurrent publishers, retries and consumers.

## Supported Notification Contracts

The shared event schema currently supports:

- OTP_REQUESTED
- PASSWORD_RESET_REQUESTED
- INVITATION_CREATED

Workspace additionally produces organization-created, updated and deleted events.

Those organization lifecycle events are not currently supported by the Notification Service's shared validation and routing pipeline.

Their consumer-facing contracts and intended routing require further alignment.

## Producer Reliability

Identity and Workspace use PostgreSQL-backed transactional outbox workers.

The workers support:

- Concurrent claiming using SKIP LOCKED.
- Persistent retry scheduling.
- Bounded exponential backoff.
- Stale-processing recovery.
- Claim renewal and fencing.

Kafka publication occurs outside the database claim transaction.

## Consumer Reliability

Notification Service validates received messages using shared Zod schemas.

Email records are created idempotently using a database uniqueness constraint on eventId.

Consumer startup failures are retried with bounded increasing delays.

## Retry and Dead-Letter Architecture

Additional components exist for:

- Permanent and transient failure classification.
- Kafka retry topics.
- Retry envelopes.
- Database-backed retry jobs.
- Claim leases.
- Dead-letter publication.

The current retry-topic policy specifies three retries after the initial attempt, using 5-second, 15-second and 45-second delays.

These components are not fully wired into the active notification consumer lifecycle.

The active consumers still log and propagate processing failures.

## Delivery Semantics

WorkSphere is designed around at-least-once messaging.

Duplicate publication may occur if Kafka accepts a message before the outbox worker records completion.

Idempotent consumers are therefore necessary.

Exactly-once execution of external side effects is not guaranteed.

Terminal failures also require operational handling.

## Future Improvements

- Complete durable consumer retry and DLQ integration.
- Align all published events with shared schemas and subscriber requirements.
- Introduce automated user-projection synchronization.
- Add replay and reconciliation mechanisms.
- Monitor consumer lag and outbox backlog.
- Define ordering requirements for state-changing events.

## Related Documentation

- [Transactional Outbox](outbox-pattern.md)
- [Shared Contracts](shared-contracts.md)
- [Notification Service](notification-service.md)
- [Architecture Decision Records](../adrs/)