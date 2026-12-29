# ADR-001: Monorepo Architecture with npm Workspaces and Turborepo

**Status:** Accepted  
**Project:** WorkSphere  
**Decision:** Maintain applications and shared packages in a single repository using npm workspaces and Turborepo.

## Context

WorkSphere is a multi-service collaboration platform with separate backend services, a frontend application, and reusable packages.

These components share TypeScript contracts, utilities, and development tooling while maintaining distinct responsibilities.

Managing each component in a separate repository would introduce additional overhead for dependency management, local development, and changes spanning multiple services.

We needed a repository structure that supports code reuse and coordinated development without compromising service boundaries.

## Decision

We adopted a monorepo architecture using:

- **npm workspaces** for package management and local workspace linking.
- **Turborepo** for task orchestration and dependency-aware builds.
- **Shared packages** for reusable contracts, types, and utilities.
- **Independent applications** for separate business responsibilities.

The root `package.json` defines two workspace groups:

```json
{
  "workspaces": ["apps/*", "packages/*"]
}
```

Turborepo orchestrates development, builds, tests, and linting across these workspaces.

For build tasks, the configuration uses:

```json
{
  "build": {
    "dependsOn": ["^build"],
    "outputs": ["dist/**"]
  }
}
```

This ensures that dependency build tasks execute before dependent workspace build tasks, based on the workspace dependency graph.

Development tasks are configured as persistent and are not cached.

## Alternatives Considered

### 1. Separate repositories per service

Each service could have its own repository, dependencies, and delivery workflow.

**Advantages:**
- Stronger repository-level isolation.
- Independent access controls and release workflows.
- Smaller individual codebases.

**Disadvantages:**
- Additional coordination for shared contract changes.
- Repeated development tooling and configuration.
- More complex cross-service changes and local setup.

This approach was not selected because the additional operational overhead was unnecessary for the project's current development stage.

### 2. Monorepo without Turborepo

npm workspaces alone could manage dependencies, with scripts handling execution.

**Advantages:**
- Fewer tools.
- Simpler initial configuration.

**Disadvantages:**
- Less structured task orchestration.
- Manual management of complex build dependencies.
- Fewer opportunities for task caching and incremental execution.

This was not selected because Turborepo provides useful orchestration as the number of workspaces increases.

## Consequences

### Positive

- Shared packages can be developed alongside their consumers.
- Cross-service contract changes can be coordinated in one repository.
- Common development commands are available from the repository root.
- Dependency-aware build execution reduces manual ordering.
- New services can follow the existing workspace structure.

### Trade-offs

- Repository size and dependency complexity increase as the platform grows.
- Changes to shared packages can affect multiple applications.
- Shared packages require careful ownership and compatibility management.
- Build orchestration does not automatically guarantee independent service deployments.

## Architectural Constraints

The monorepo is a source-code organization decision, not a decision to merge service responsibilities.

The following principles apply:

1. Each service owns its business logic and persistence responsibilities.
2. Services must not directly import another service's internal implementation.
3. Shared packages should contain reusable contracts, types, and utilities rather than service-specific business logic.
4. Cross-service communication should use explicitly defined interfaces, such as APIs or events.
5. Shared dependencies must not create circular coupling between services.

## Limitations

Turborepo supports task orchestration and caching, but its presence alone does not establish that all builds and tests are incremental or that production deployment pipelines are independently configured.

Those capabilities depend on task configuration, dependency declarations, and CI/CD implementation.

## Outcome

The monorepo provides a practical foundation for developing WorkSphere's applications and shared packages together while preserving logical service boundaries.

This decision can be revisited if repository scale, team ownership, security requirements, or independent delivery needs justify separating services into individual repositories.