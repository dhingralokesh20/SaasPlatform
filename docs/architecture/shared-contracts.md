# Shared Contracts

## Overview

The `@worksphere/shared-contracts` package defines event contracts shared across WorkSphere services.

Services use these contracts to exchange information without depending on another service's internal models or implementation.

## Package Structure

```text
packages/shared-contracts/
├── src/
│   ├── events/
│   │   ├── auth/
│   │   ├── invitation/
│   │   ├── aggregate-types.ts
│   │   ├── base.event.ts
│   │   ├── event-types.ts
│   │   └── event.schema.ts
│   └── index.ts
├── package.json
└── tsconfig.json
```

## Base Event Envelope

```ts
export interface EventEnvelope<T> {
  eventId: string;
  eventType: string;
  aggregateType: string;
  aggregateId: string | null;
  schemaVersion: number;
  publishedAt: string;
  payload: T;
  source: string;
}
```

## Runtime Validation

TypeScript interfaces provide compile-time type checking but cannot validate incoming Kafka messages at runtime.

The shared package therefore provides Zod schemas for supported events.

Consumers validate incoming JSON against EventSchema before routing events to handlers.

The current validation schema accepts schemaVersion 1.

## Supported Events

| Event | Aggregate Type | Purpose |
|---|---|---|
| OTP_REQUESTED | USER | OTP delivery |
| PASSWORD_RESET_REQUESTED | USER | Password reset notification |
| INVITATION_CREATED | INVITATION | Organization invitation notification |

## OTP Delivery Contract

OTP delivery events contain encrypted OTP envelopes instead of plaintext numeric OTPs.

```ts
export interface EncryptedOtpEnvelope {
  version: 1;
  algorithm: "aes-256-gcm";
  keyVersion: number;
  iv: string;
  authTag: string;
  ciphertext: string;
}

export interface OtpRequestedPayload {
  email: string;
  encryptedOtp: EncryptedOtpEnvelope;
  year: string;
}

export type OtpRequestedEvent =
  EventEnvelope<OtpRequestedPayload> & {
    eventType: "OTP_REQUESTED";
    aggregateType: "USER";
  };
```

The encryption envelope is a cross-service wire contract.

Changes must remain compatible with both the producing and receiving service.

## Adding a New Event

1. Define the event payload.
2. Register its event type and aggregate type.
3. Define the TypeScript event contract.
4. Add runtime schema validation.
5. Include the event in the shared discriminated union.
6. Export the contract through the package entry point.
7. Build the shared package.
8. Update relevant producers and consumers.
9. Test compatibility and unsupported-message behavior.

## Development Commands

```bash
npm run build -w @worksphere/shared-contracts

npm test -w @worksphere/shared-contracts

npm run typecheck -w @apps/identity-service

npm run typecheck -w @apps/workspace-service

npm run typecheck -w @apps/notification-service
```

## Versioning

Published events should be treated as service APIs.

Prefer backward-compatible changes where consumers can support them.

Breaking changes require explicit versioning and coordinated rollout.

The current implementation validates version 1; support for multiple simultaneous schema versions remains future work.

## Guidelines

Shared contracts should not contain:

- Service-specific business logic.
- Database models or repositories.
- Redis implementation details.
- Password hashes or OTP verification hashes.
- Unnecessary sensitive data.

Consumers should independently validate messages before trusting their contents.

## Current Limitations

Not all events published by Workspace Service have corresponding shared validation schemas.

Shared envelope definitions and encryption utilities also require further consolidation.

## References

- [Event-Driven Architecture](event-driven-architecture.md)
- [Notification Service](notification-service.md)
- [Architecture Decision Records](../adrs/)