# ADR-004: Frontend Framework Selection — Angular

**Status:** Accepted  
**Project:** WorkSphere  
**Decision:** Use Angular with TypeScript as the frontend framework for WorkSphere.

## Context

WorkSphere is a multi-tenant collaboration platform with frontend requirements that are expected to grow as the Identity, Workspace, and Notification domains evolve.

The frontend will need to support workflows such as authentication, organization management, invitations, membership management, and other workspace-related features.

As these workflows grow, the application needs a maintainable structure for routing, UI components, forms, API integration, and shared functionality.

We needed to select a frontend framework that provides architectural conventions without requiring every application-level pattern to be designed from scratch.

## Decision

WorkSphere uses **Angular** as its frontend framework.

The frontend application is located at:

`apps/ui`

It is part of the same npm-workspaces monorepo as the backend services and shared packages.

The current frontend package includes:

- Angular 21 and TypeScript
- Angular Router
- Angular Forms
- Angular Material and CDK
- RxJS
- Tailwind CSS
- Vitest for testing

These dependencies establish the frontend technology stack. Their presence does not imply that all planned frontend workflows are implemented.

### 1. Structured application architecture

Angular provides conventions for organizing application features, components, routes, and services.

This is useful for WorkSphere because the frontend will span multiple functional domains.

A structured approach should make it easier to maintain feature boundaries as the application grows.

### 2. Dependency injection

Angular provides a built-in dependency injection system.

This supports the separation of UI components from reusable services and infrastructure concerns.

For example, API clients and authentication-related functionality can be provided through injectable services rather than being duplicated across components.

### 3. TypeScript integration

Angular is built around TypeScript, which is also used across WorkSphere's backend services and shared packages.

This provides consistency in development tooling and type-checking practices.

However, using TypeScript across services does not automatically guarantee runtime compatibility between frontend and backend contracts.

API responses and externally received data still require appropriate validation and error handling.

### 4. Routing and forms

Angular provides official routing and forms capabilities.

These are relevant to the planned authentication and workspace-management interfaces.

Using framework-supported capabilities reduces the need to introduce separate libraries for fundamental application concerns.

### 5. UI component ecosystem

Angular Material and CDK provide reusable UI components and lower-level interaction primitives.

Tailwind CSS provides utility-based styling.

These technologies can be used together, with care taken to maintain consistent styling and avoid unnecessary duplication.

## Alternatives Considered

### 1. React

**Advantages:**
- Large ecosystem and community.
- Flexible component composition.
- Broad availability of supporting libraries.

**Trade-offs:**
- More architectural decisions are left to the application team.
- Additional conventions or libraries may be needed for dependency management and application structure.

React was a viable alternative, but Angular's built-in conventions were preferred for this project.

### 2. Vue

**Advantages:**
- Approachable component model.
- Progressive adoption.
- Good developer experience.

**Trade-offs:**
- Different ecosystem and architectural conventions from the selected approach.
- Less alignment with the developer's existing Angular experience.

Vue was not selected.

### 3. Angular

**Advantages:**
- Built-in dependency injection.
- Official routing and forms capabilities.
- Strong TypeScript integration.
- Established architectural conventions.
- Familiarity from enterprise application development.

**Trade-offs:**
- Additional framework concepts and learning requirements.
- More prescribed structure than lightweight alternatives.
- Framework upgrades require compatibility management across Angular packages and tooling.

Angular was selected.

## Consequences

### Positive

- Consistent frontend framework and tooling.
- Clear mechanisms for routing, dependency injection, and forms.
- Strong TypeScript support.
- Access to Angular Material, CDK, and the Angular ecosystem.
- A foundation for organizing the application into maintainable features.

### Trade-offs

- Developers must understand Angular-specific concepts and conventions.
- Framework and dependency upgrades require coordination.
- Application architecture still requires deliberate decisions about state management, API boundaries, error handling, and reusable components.
- Shared TypeScript types alone do not provide runtime validation or security guarantees.

## Architectural Boundaries

The frontend is responsible for user interaction, presentation, navigation, form handling, and communicating with backend APIs.

Backend services remain responsible for authoritative authentication, authorization, business rules, and data integrity.

Frontend route guards and UI visibility controls must not be treated as substitutes for backend authorization.

The frontend should interact with backend services through defined API contracts rather than directly accessing backend databases or internal repositories.

## Current Implementation Scope

The Angular application and its framework dependencies exist in the WorkSphere monorepo.

This ADR records the framework selection and intended architectural direction. It does not assert that all authentication, workspace-management, or other planned frontend features are complete.

Feature implementation and operational readiness must be evaluated separately.

## Related Decisions

- ADR-001: Monorepo Architecture
- ADR-002: JWT Authentication with Database-Backed Sessions
- ADR-003: Domain Ownership and Service Boundaries

## Outcome

WorkSphere adopts Angular and TypeScript for its frontend application.

The decision prioritizes a structured application framework, built-in dependency injection, official routing and forms support, and consistency with the project's TypeScript-based development environment.