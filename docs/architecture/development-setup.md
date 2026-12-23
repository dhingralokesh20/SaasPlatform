# Development Setup

## Prerequisites

- Git
- Node.js 22
- npm
- Docker
- Docker Compose
- SMTP credentials or a local email testing provider

The Docker Compose environment provides PostgreSQL, Redis, Kafka and Nginx.

## Clone the Repository

```bash
git clone https://github.com/dhingralokesh20/SaasPlatform.git

cd SaasPlatform

git checkout dev

npm install
```

WorkSphere uses npm workspaces and Turborepo.

Dependencies are installed from the repository root.

## Environment Configuration

Configure the required environment files before starting applications.

The configuration is divided into:

- Root Docker Compose environment.
- Identity Service environment.
- Workspace Service environment.
- Notification Service environment.
- Database migration environments.

### Root Environment

The root `.env` configures Docker Compose variables, including PostgreSQL credentials, exposed ports, Kafka cluster identity and debug settings.

Check `docker-compose.yml` for the complete list.

### Identity Service

Configure:

- NODE_ENV
- PORT
- FRONTEND_URL
- DB_HOST
- DB_PORT
- DB_NAME
- DB_USER
- DB_PASSWORD
- REDIS_HOST
- REDIS_PORT
- MFA_ENABLED
- JWT_ACCESS_SECRET
- JWT_REFRESH_SECRET
- RESET_PASSWORD_TOKEN_SECRET
- ACCESS_TOKEN_EXPIRY
- REFRESH_TOKEN_EXPIRY
- REFRESH_TOKEN_EXPIRY_REMEMBER_ME
- OTP_DELIVERY_ENCRYPTION_KEY

### Workspace Service

Configure:

- Standard PostgreSQL connection settings.
- Standard Redis connection settings.
- Application port and frontend URL.
- Compatible JWT configuration.
- Identity database connection settings for the current user synchronization script.

### Notification Service

Configure:

- Standard PostgreSQL connection settings.
- SMTP_HOST
- SMTP_PORT
- SMTP_SECURE
- SMTP_USER
- SMTP_PASSWORD
- SMTP_FROM
- OTP_DELIVERY_ENCRYPTION_KEY

Identity and Notification must receive compatible OTP encryption keys.

Generate a local development key using:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

Store the generated value securely in both service configurations.

Never commit real environment files, credentials, encryption keys or database backups.

## Build Shared Contracts

The shared-contracts package must be built before dependent applications consume its compiled exports.

```bash
npm run build -w @worksphere/shared-contracts
```

Rebuild the package after modifying shared contracts.

## Docker Infrastructure

The root Docker Compose configuration defines:

- PostgreSQL 16.
- Redis 7.
- Three Kafka KRaft nodes.
- Identity Service.
- Workspace Service.
- Notification Service.
- Angular frontend.
- Nginx.

Validate the Compose configuration:

```bash
docker compose --env-file .env config --quiet
```

Start infrastructure dependencies:

```bash
docker compose --env-file .env up -d \
  postgres redis kafka-1 kafka-2 kafka-3
```

## Database Initialization

The PostgreSQL initialization script creates:

- identity_db
- workspace_db
- notification_db

Initialization scripts run when PostgreSQL initializes a new data directory.

Existing Docker volumes may already contain initialized databases.

## Database Migrations

Create `.env.migration` inside each backend service directory with the appropriate database connection settings.

When running migrations from the host, use the host-accessible database address and mapped port.

Run the migrations:

```bash
npm run migration:up -w @apps/identity-service

npm run migration:up -w @apps/workspace-service

npm run migration:up -w @apps/notification-service
```

Verify migration status:

```bash
npm run migration:status -w @apps/identity-service

npm run migration:status -w @apps/workspace-service

npm run migration:status -w @apps/notification-service
```

## Start Applications

After configuring environments and applying migrations:

```bash
docker compose --env-file .env up --build -d
```

Inspect service status:

```bash
docker compose ps
```

Inspect logs:

```bash
docker compose logs -f identity-service

docker compose logs -f workspace-service

docker compose logs -f notification-service
```

Nginx exposes the frontend through port 80.

## User Projection Synchronization

Workspace Service currently uses a standalone synchronization script to populate platform_users.

With both database connections configured, run:

```bash
npm run sync:platform-users -w @apps/workspace-service
```

Automatic Kafka-driven user synchronization is not yet implemented.

## Development Commands

Build applications:

```bash
npm run build
```

Run TypeScript checks:

```bash
npm run typecheck -w @apps/identity-service

npm run typecheck -w @apps/workspace-service

npm run typecheck -w @apps/notification-service
```

Run service unit tests:

```bash
npm test -w @apps/identity-service -- --run

npm test -w @apps/workspace-service -- --run

npm test -w @apps/notification-service -- --run

npm test -w @worksphere/shared-contracts
```

Notification Service also provides a PostgreSQL integration test command:

```bash
npm run test:integration -w @apps/notification-service
```

Configure an isolated integration database before running integration tests.

## Known Setup Limitations

- Environment templates need further standardization.
- Kafka broker addresses are configured for the Docker network.
- Shared-contract build order must be respected.
- Database migrations must be applied before dependent workers start.

A clean Linux installation should be verified before these instructions are considered fully reproducible.

## Stop the Environment

```bash
docker compose down
```

Named Docker volumes are preserved by default.

Removing volumes also removes persistent development data.

## Additional Resources

- [Development Commands](../commands.md)
- [Debugging](debugging.md)
- [Architecture Overview](architecture-overview.md)