# Notification Service — Technical Flow

## Request Lifecycle

```mermaid
sequenceDiagram
    participant Kafka
    participant Consumer
    participant Router
    participant Handler
    participant EmailDB as Email Repository
    participant Worker
    participant SMTP

    Kafka->>Consumer: Domain event
    Consumer->>Consumer: Parse and validate
    Consumer->>Router: Validated event
    Router->>Handler: Route by event type
    Handler->>EmailDB: Create if not exists by eventId
    EmailDB-->>Handler: Email record
    Handler-->>Consumer: Processing complete
    Worker->>EmailDB: Retrieve pending emails
    Worker->>EmailDB: Mark PROCESSING
    Worker->>Worker: Render template
    Worker->>SMTP: Send email
    SMTP-->>Worker: Delivery submission result
    Worker->>EmailDB: Record SENT or FAILED
```

## Consumer Entry Point

The Identity and Workspace consumers subscribe to their corresponding domain topics.

Both use eventMessageHandler as the active KafkaJS adapter.

The shared processEvent function:

1. Rejects null message values.
2. Parses incoming JSON.
3. Validates the event against EventSchema.
4. Delegates to the supplied event router.

## Event Routing

Domain routers select handlers according to eventType.

Unsupported routes raise a PermanentEventError.

Handlers translate validated domain-event payloads into notification-specific operations.

## Email Persistence

The email service delegates persistent record creation to the email repository.

The repository's createIfNotExists operation uses eventId as its idempotency key.

It first checks for an existing record.

If concurrent consumers encounter an eventId uniqueness violation, the losing operation retrieves the existing record instead of repeatedly failing.

Other database failures are propagated.

## Email Processing States

```mermaid
stateDiagram-v2
    [*] --> PENDING
    PENDING --> PROCESSING
    PROCESSING --> SENT: Provider accepts request
    PROCESSING --> FAILED: Processing failure
```

SENT indicates that the configured provider accepted the send request.

It does not guarantee delivery to the recipient's inbox.

## OTP Template Rendering

For OTP email records, the worker:

1. Reads the encrypted OTP envelope.
2. Validates and decrypts the envelope.
3. Validates that the decrypted value contains numeric characters.
4. Supplies the OTP to the template renderer in memory.
5. Sends the rendered email through the configured provider.

Malformed encrypted payloads fail processing.

Legacy plaintext-only OTP records are not supported.

## Message Processing Failures

Permanent failures include:

- Null message values.
- Malformed JSON.
- Invalid event schemas.
- Unsupported event routes.

Other failures are classified as potentially transient.

The active consumer adapter logs and propagates processing errors.

## Retry Components

The repository contains separate retry-aware handlers, retry consumers, retry publishers and database-backed retry repositories.

These components preserve original source-message identity and failure metadata.

Database retry jobs support concurrent claiming, leases and fencing.

The DLQ worker separates Kafka publication from database completion.

The full retry-aware processing pipeline is not currently started by the service bootstrap.

## Failure Boundaries

| Scenario | Current Behavior |
|---|---|
| Event redelivered | Existing email record is returned |
| Concurrent duplicate email insertion | Unique constraint protects record creation |
| Invalid event | Classified and propagated as a processing failure |
| Worker crashes after claiming email | Email may remain PROCESSING |
| Provider accepts email but completion update fails | Delivery outcome may become ambiguous |
| Multiple workers select the same pending email | Duplicate delivery is possible |

## Related Documentation

- [Notification Service](notification-service.md)
- [Event-Driven Architecture](event-driven-architecture.md)
- [Transactional Outbox](outbox-pattern.md)