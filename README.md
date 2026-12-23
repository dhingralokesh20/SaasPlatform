# WorkSphere

A multi-tenant SaaS platform where one user can belong to many organizations.

I'm building it to work through backend problems that go beyond CRUD: getting events out reliably, handling duplicates, managing sessions, and keeping clear boundaries between services. It's a personal project in active development and isn't deployed to production.

## Architecture

```mermaid
flowchart LR
    UI[Angular UI] --> Identity[Identity service]
    UI --> Workspace[Workspace service]

    Identity --> IDB[(Identity DB<br/>+ outbox)]
    Workspace --> WDB[(Workspace DB<br/>+ outbox)]
    Identity --> Redis[(Redis)]
    Workspace --> Redis

    IDB -->|outbox worker| Kafka{{Kafka}}
    WDB -->|outbox worker| Kafka
    Kafka --> Notification[Notification service]
    Notification --> NDB[(Email queue)]
    NDB -->|email worker| Email[SMTP]
```

Each service owns its own PostgreSQL database. Services talk to each other through Kafka events defined in a shared contracts package.

## What works today

| Area | Status |
|---|---|
| Registration, login, email MFA, password recovery | ✅ Working |
| Sessions: refresh-token rotation, logout from one or all devices | ✅ Working, with [known gaps](#known-gaps) |
| Event publishing: transactional outbox, retries, crash recovery | ✅ Working |
| Email notifications for OTP and password reset | ✅ Working |
| Organizations and memberships | 🚧 In progress |
| Invitations | 🚧 Creation only, no acceptance yet |
| Consumer retries and dead-letter queue | 🚧 Components built, not connected yet |
| Roles and permissions | 📋 Planned |

## Engineering decisions worth reading

- **[Transactional outbox](docs/adrs/ADR-009-transactional-outbox-pattern.md):** state changes and their events commit together, so an event isn't lost when Kafka is down. Covers retries, stale-claim recovery and claim fencing.
- **[Service boundaries](docs/adrs/ADR-003-service-boundaries.md):** what each service owns, and what it must not touch.
- **[Local user projections](docs/adrs/ADR-014-user-projection.md):** why the workspace service keeps its own copy of user data, and what that costs.
- **[Monorepo](docs/adrs/ADR-001-monorepo.md):** npm workspaces and Turborepo, and the alternatives I considered.

All decisions are in [docs/adrs](docs/adrs/), and the [documentation index](docs/README.md) covers how each part works.

## Known gaps

These are the main ones. The ADRs describe the trade-offs in more detail.

- Creating an organization currently fails because of a missing membership field.
- Organization events are published, but the notification service doesn't support them yet.
- Refresh-token reuse detection is being reworked.
- User data is copied to the workspace service by a script, not by events.
- There is no CI pipeline yet.

## Tech stack

| | |
|---|---|
| **Backend** | Node.js, TypeScript, Express, Sequelize, Zod |
| **Data** | PostgreSQL, Redis |
| **Messaging and jobs** | Kafka, BullMQ |
| **Frontend** | Angular, Angular Material, Tailwind CSS |
| **Tooling** | npm workspaces, Turborepo, Docker Compose, Nginx, Vitest |

## Getting started

You need Node.js 22, Docker and Docker Compose.

```bash
git clone https://github.com/dhingralokesh20/SaasPlatform.git
cd SaasPlatform
npm install
npm run build -w @worksphere/shared-contracts
```

The services also need environment files and database migrations before they start. Follow the [development setup guide](docs/architecture/development-setup.md) for both.

Run the tests:

```bash
npm test -w @apps/identity-service -- --run
npm test -w @apps/workspace-service -- --run
npm test -w @apps/notification-service -- --run
npm test -w @worksphere/shared-contracts
```

## Repository layout

```text
apps/
  identity-service/       Users, authentication, sessions, MFA
  workspace-service/      Organizations, memberships, invitations
  notification-service/   Kafka consumers and email delivery
  ui/                     Angular frontend
packages/
  shared-contracts/       Event types and validation schemas
docs/                     Architecture docs and decision records
infra/                    Nginx and database setup
```

## Author

Built by [Lokesh Dhingra](https://www.linkedin.com/in/lokesh-dhingra/).
