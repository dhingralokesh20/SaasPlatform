# WorkSphere UI

The Angular frontend for WorkSphere.

## Technology Stack

- Angular 21
- TypeScript
- Angular Material
- Tailwind CSS
- RxJS
- Vitest

## Current Features

- Registration and login interfaces.
- Multi-factor authentication.
- Password recovery.
- Cookie-based authentication.
- Authentication state initialization.
- Route guards.
- Automatic token-refresh handling.
- Workspace application shell.

## Development

Run from the repository root:

```bash
npm install

npm run dev -w @apps/ui
```

The development server is available at:

```text
http://localhost:4200
```

Backend services must be running for authentication and API-dependent functionality.

The current API base URL is configured in `src/environments/environment.ts`.

## Build

```bash
npm run build -w @apps/ui
```

## Testing

```bash
npm test -w @apps/ui
```

## Application Structure

```text
src/app/
├── api/
├── constants/
├── guards/
├── interceptor/
├── intializer/
├── interfaces/
├── layout/
├── pages/
├── service/
└── state/
```

## Documentation

- [Frontend Architecture](../../docs/architecture/frontend-arhcitecture.md)
- [System Architecture](../../docs/architecture/architecture-overview.md)
- [Development Setup](../../docs/architecture/development-setup.md)

The frontend is part of an actively developed engineering project. Some workspace-facing routes are initial interfaces rather than complete business workflows.