# Debugging Backend Services

## Overview

WorkSphere supports backend debugging through Docker Compose, nodemon and the Node.js Inspector.

## Debug Configuration

Configure the root `.env.debug` file using the normal Docker environment variables and the required debugger settings.

```env
DEBUG_SERVICE=identity
IDENTITY_DEBUG_PORT=9229
WORKSPACE_DEBUG_PORT=9230
NOTIFICATION_DEBUG_PORT=9231
```

Select the service to debug through DEBUG_SERVICE.

Supported selections are identity, workspace and notification.

## Start the Environment

```bash
docker compose --env-file .env.debug up
```

## Attach a Debugger

Use a Node.js attach configuration in VS Code or another compatible debugger.

The intended default host ports are:

| Service | Host Debug Port |
|---|---|
| Identity | 9229 |
| Workspace | 9230 |
| Notification | 9231 |

Inside each backend container, the Node.js Inspector uses port 9229.

Configure source mapping between the local application directory and its corresponding container directory.

A committed VS Code launch configuration is not currently present on dev.

## Example

Set a breakpoint within the Identity authentication service.

Trigger the relevant authentication API from the frontend or an HTTP client.

Inspect request context, service execution, database queries and the call stack.

Avoid exposing secret values through debugger output or screenshots.

## Troubleshooting

Check running containers:

```bash
docker compose ps
```

Inspect application logs:

```bash
docker compose logs -f identity-service
```

Check shared-contract compilation and TypeScript dependency compatibility when services fail to start.

See the historical investigations under `docs/debug-logs/`.

## Security

Debugger ports are intended for controlled local development.

Do not expose the Node.js Inspector to publicly accessible networks.

## Return to Normal Development

```bash
docker compose down

docker compose --env-file .env up
```