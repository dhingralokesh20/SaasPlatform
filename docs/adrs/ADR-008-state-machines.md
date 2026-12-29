# ADR-008: Explicit State Transition Validation for Authentication Workflows

## Status

Accepted

## Context

Authentication workflows involve multiple stages, conditional paths, and security-sensitive operations.

For example, login may require only password verification or an additional MFA challenge.

As authentication features expand, managing these transitions through scattered conditional statements can make it difficult to determine which state changes are permitted.

WorkSphere needs an approach that makes valid transitions explicit while keeping authentication business logic separate from transition validation.

## Decision

Use workflow-specific, declarative state transition maps backed by a reusable transition validator.

The current implementation supports the login authentication flow.

The state machine validates transitions but does not own persistence, execute authentication operations, or automatically update stored workflow state.

The authentication service remains responsible for orchestrating the workflow and its side effects.

## Current Login States

The implemented states are:

- `PASSWORD_VERIFIED`
- `MFA_PENDING`
- `AUTHENTICATED`

The allowed transitions are:

| Current state | Next state |
|---|---|
| PASSWORD_VERIFIED | MFA_PENDING |
| PASSWORD_VERIFIED | AUTHENTICATED |
| MFA_PENDING | AUTHENTICATED |
| AUTHENTICATED | No further transitions |

The first transition depends on whether MFA is enabled.

An invalid transition throws `InvalidStateTransitionError`.

The current model begins after password verification. It does not model credential submission or password-validation failures as states.

## Implementation Design

### Reusable Transition Validator

`DefaultStateMachine<TState>` accepts a transition map and exposes:

- `canTransition()` to check whether a transition is allowed.
- `transition()` to validate a transition and return the destination state.

It does not maintain a mutable current-state property.

### Workflow-Specific Configuration

`LoginStateMachine` extends the reusable validator and supplies `LOGIN_TRANSITIONS`.

This separates generic validation logic from login-specific transition rules.

### Authentication Orchestration

`AuthService` coordinates password verification, MFA challenge creation, OTP verification, and session creation.

The state machine validates the permitted transitions within this orchestration.

### Challenge Persistence

When MFA is required, `LoginChallengeService` stores a challenge in Redis with a five-minute TTL.

The challenge contains:

- User ID
- Email
- Current challenge state
- Remember-me preference

The challenge is retrieved during MFA verification and removed after successful authentication.

Redis persistence belongs to the challenge service, not the state machine.

## Alternatives Considered

### Conditional Logic Only

**Not selected as the primary transition model.**

Conditional statements remain necessary for business decisions, but spreading allowed transitions across multiple handlers makes them harder to review and test consistently.

### Full Stateful Workflow Engine

**Not selected.**

A full workflow engine could own state persistence, transition execution, retries, and workflow recovery.

This would introduce additional complexity beyond the requirements of the current login flow.

### Declarative Transition Validator

**Selected.**

A small reusable abstraction makes permitted transitions explicit without coupling the state machine to Redis, PostgreSQL, OTP generation, or session creation.

## Consequences

### Benefits

- Allowed transitions are defined in one place.
- Invalid transitions can be rejected consistently.
- Transition rules can be unit-tested independently.
- Workflow-specific maps can reuse the same validation logic.
- Authentication side effects remain outside the transition validator.

### Trade-offs

- Business logic and transition validation remain separate, requiring correct orchestration.
- The state machine does not enforce atomicity between state changes and side effects.
- The abstraction adds complexity compared with simple conditional statements.
- Redis challenge state is not automatically synchronized by the validator.

## Current Limitations

1. The transition validator is stateless and trusts the source state supplied by its caller.
2. The MFA challenge's state is stored in Redis, but the validator does not persist the returned destination state.
3. MFA verification, session creation, and challenge deletion are separate operations rather than one atomic workflow transition.
4. Challenge retrieval and deletion are not an atomic consume operation. Concurrent requests may retrieve the same challenge before either deletes it.
5. The transition model does not currently represent expired, cancelled, failed, or locked authentication states.
6. Only the login workflow has a concrete transition map in the Identity Service.

## Future Considerations

- Introduce additional states only when supported by real workflow requirements.
- Review atomic challenge consumption to prevent concurrent MFA completion.
- Add tests for failure boundaries between OTP verification, session creation, and challenge cleanup.
- Consider persisted state transitions or a workflow engine if authentication flows become substantially more complex.
- Extend transition maps to password recovery and registration only when their lifecycle requirements justify the abstraction.

## Implementation References

- `apps/identity-service/src/state-machine/DefaultStateMachine.ts`
- `apps/identity-service/src/state-machine/auth/login/LoginState.ts`
- `apps/identity-service/src/state-machine/auth/login/LoginStateMachine.ts`
- `apps/identity-service/src/state-machine/auth/login/LoginTransistionMap.ts`
- `apps/identity-service/src/state-machine/auth/login/loginChallengeService.ts`
- `apps/identity-service/src/services/auth.service.ts`