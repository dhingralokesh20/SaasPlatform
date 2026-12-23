# Turborepo Configuration

## Purpose

WorkSphere uses Turborepo to coordinate development, build and testing tasks across npm workspaces.

Turborepo is a task orchestration tool, not a replacement for TypeScript, npm or the individual application build systems.

## Current Configuration

```json
{
  "$schema": "https://turbo.build/schema.json",
  "tasks": {
    "build": {
      "dependsOn": ["^build"],
      "outputs": ["dist/**"]
    },
    "dev": {
      "cache": false,
      "persistent": true
    },
    "start": {
      "cache": false
    },
    "lint": {},
    "test": {}
  }
}
```

## Build Dependencies

The upstream build dependency instructs Turborepo to build declared workspace dependencies before their consumers.

This is particularly relevant to the shared-contracts package.

Correct ordering depends on the application dependency declarations.

## Development Tasks

Development tasks remain active while services are running.

They are configured as persistent and non-cacheable.

## Commands

```bash
npm run build
npm run dev
npm run start
npm test
```

Individual applications can also be targeted directly:

```bash
npm run build -w @worksphere/shared-contracts
```

## Current Limitations

- Test tasks do not declare upstream build dependencies.
- Cache correctness depends on accurate input and output configuration.
- Not every workspace necessarily implements every root task.
- Environment-dependent build behavior requires explicit configuration.

Remote caching and production CI/CD optimization remain future work.