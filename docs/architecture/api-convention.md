# API Conventions

## Overview

Identity and Workspace services expose HTTP APIs using Express.

Routes are registered through service-specific configuration and controller mappings.

## Route Organization

Service-local routes are grouped by business domain.

Examples:

```text
POST /auth/login
GET  /auth/me
POST /auth/refreshToken
GET  /organization/list
```

Nginx provides service-specific routing prefixes in the Docker environment.

Explicit API version prefixes such as `/v1` are not currently implemented.

## HTTP Methods

| Method | Usage |
|---|---|
| GET | Retrieve resources |
| POST | Create resources or execute workflows |
| PATCH | Partially update resources |
| PUT | Update resources where supported |
| DELETE | Remove or disable resources |

A DELETE operation may perform soft deactivation rather than physical deletion.

## Successful Responses

```json
{
  "success": true,
  "data": {}
}
```

Some successful operations return only a success flag.

## Error Responses

```json
{
  "success": false,
  "message": "Request could not be completed",
  "code": "ERROR_CODE"
}
```

Additional error data may be included where applicable.

## Validation

Request payloads are validated using Zod schemas.

Request normalization may occur before validation.

Business invariants and authorization checks remain service-layer responsibilities.

## Authentication

Authentication uses access-token cookies.

Refresh-token cookies are used for access-token renewal.

Protected routes apply authentication or session-validation middleware according to their requirements.

Organization access additionally requires membership validation.

## Future Improvements

- Explicit API versioning.
- OpenAPI documentation.
- Consistent pagination and filtering.
- Unified API error contracts.
- API compatibility tests.