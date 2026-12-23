# Notification Service

## Overview

Notification Service owns asynchronous notification processing and email delivery.

It consumes supported domain events from Kafka without needing direct access to Identity or Workspace databases.

## Responsibilities

- Subscribe to domain event topics.
- Validate incoming events.
- Route events to domain-specific handlers.
- Create persistent email delivery records.
- Prevent duplicate email records.
- Render email templates.
- Deliver emails through an SMTP provider.
- Record delivery outcomes.

Notification Service does not own user authentication, organization membership or OTP verification.

## Architecture

```mermaid
flowchart TD
    Kafka --> Consumer[Kafka Consumers]
    Consumer --> Validation[Event Validation]
    Validation --> Router[Event Router]
    Router --> Handler[Event Handler]
    Handler --> Service[Email Service]
    Service --> DB[(Notification PostgreSQL)]
    DB --> Worker[Email Worker]
    Worker --> Renderer[Template Renderer]
    Renderer --> Provider[SMTP Provider]
```

## Supported Notifications

| Event | Notification |
|---|---|
| OTP_REQUESTED | OTP email |
| PASSWORD_RESET_REQUESTED | Password reset email |
| INVITATION_CREATED | Organization invitation email |

The invitation notification handler exists on dev; the complete invitation workflow is independently under development.

## Consumer Groups

Notification Service uses separate consumer groups for Identity and Workspace events.

| Source Topic | Consumer Group |
|---|---|
| identity.events | notification-identity-service |
| workspace.events | notification-workspace-service |

Consumer startup uses retry delays of 1, 2, 5, 10 and 30 seconds.

## Persistent Email Queue

Kafka events are converted into email records before delivery.

The email queue stores:

- Originating event identifier.
- Recipient.
- Email type.
- Template identifier.
- Template payload.
- Processing status.
- Delivery metadata.
- Failure information.

This separates Kafka consumption from external provider latency.

## Idempotency

The email table enforces uniqueness on eventId.

Repeated events return the existing email record.

Concurrent insertion conflicts involving eventId are handled by retrieving the record created by the successful operation.

This provides idempotent email creation, not exactly-once email delivery.

## Email Delivery Worker

The background worker polls pending records every five seconds with a batch size of ten.

It renders email templates and invokes the SMTP provider.

Processing outcomes are recorded using email status fields.

## OTP Protection

OTP emails are persisted with encrypted delivery envelopes.

The worker decrypts OTPs in memory immediately before rendering.

Decrypted OTPs are not written back to email records.

## Retry and DLQ Status

The repository contains components for consumer retries, failure classification, durable retry jobs and dead-letter publication.

These are not yet fully integrated into the active notification-processing pipeline.

## Current Limitations

- Concurrent email workers do not yet have atomic claim protection.
- Failed email delivery does not have complete automatic retry handling.
- Abandoned processing records require recovery mechanisms.
- Exactly-once external email delivery is not guaranteed.
- Consumer retry and DLQ integration remains incomplete.
- Unsupported workspace lifecycle events require routing and contract alignment.

## Future Improvements

- Atomic email claiming.
- Worker leases and stale-claim recovery.
- Durable email delivery retries.
- Provider-side idempotency where available.
- Notification preferences.
- Additional delivery channels.
- Delivery and backlog metrics.

## Related Documentation

- [Notification Technical Flow](notification-service-technical-flow.md)
- [Event-Driven Architecture](event-driven-architecture.md)
- [Shared Contracts](shared-contracts.md)