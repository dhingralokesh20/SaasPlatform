# Monorepo Architecture

## Overview

WorkSphere maintains independently structured applications and shared packages within a single repository.

The monorepo uses npm workspaces for dependency management and Turborepo for task orchestration.

## Applications

- Identity Service.
- Workspace Service.
- Notification Service.
- Angular UI.

Each application maintains its own package configuration and implementation boundaries.

## Shared Packages

The shared-contracts package defines cross-service event contracts and validation schemas.

Applications consume compiled exports from the shared package.

## Dependency Management

npm workspaces provide centralized installation and local workspace linking.

Application-specific dependency versions may differ where required.

For example, frontend tooling and backend services may require different TypeScript versions.

Dependency compatibility must be checked when upgrading shared tooling.

## Build Orchestration

Turborepo coordinates configured application tasks.

The build task depends on upstream build tasks and declares dist directories as build outputs.

Development tasks are persistent and are not cached.

This enables common commands to be executed from the repository root.

```bash
npm install
npm run build
npm run dev
npm test
```

Build dependency ordering depends on correctly declared workspace dependencies.

## Architectural Boundaries

A monorepo does not imply a shared runtime or shared database.

Each service retains ownership of its domain and persistence.

Applications communicate through APIs and explicit event contracts.

Service-specific business logic should not be moved into shared packages merely for convenience.

## Benefits

- Coordinated dependency management.
- Easier cross-service contract changes.
- Consistent development commands.
- Centralized architectural documentation.

## Trade-offs

- Dependency-version conflicts require attention.
- Incorrect task dependencies may create build-order failures.
- Shared changes can affect multiple applications.
- Repository-level access is broader than in separately managed repositories.

## Related Documents

- [Project Structure](project-structure.md)
- [Turborepo Configuration](turbo.md)
- [Shared Contracts](shared-contracts.md)