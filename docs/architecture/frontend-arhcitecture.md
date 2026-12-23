# Frontend Architecture

## Overview

WorkSphere's frontend is an Angular application that provides authentication interfaces and a workspace application shell.

The frontend uses Angular 21, TypeScript, Angular Material, Tailwind CSS and RxJS.

## Architecture

```mermaid
flowchart TD
    Browser --> Angular
    Angular --> Components
    Components --> Services
    Services --> HTTPClient
    HTTPClient --> Interceptor
    Interceptor --> Backend[Backend APIs]
    Services --> AuthState
    AuthState --> Guards[Route Guards]
```

## Application Structure

- Pages and components render interfaces and handle user interactions.
- Services encapsulate API communication.
- State services expose reactive application state.
- Route guards control frontend navigation.
- HTTP interceptors handle request configuration and authentication recovery.

## Authentication State

AuthState maintains the current user and initialization state using RxJS BehaviorSubject instances.

Authentication initialization executes during application startup.

The initializer attempts to restore the authenticated user through the `/auth/me` endpoint.

If authentication fails with an unauthorized response, it attempts token refresh and requests user information again.

Guest-facing routes may bypass authentication restoration.

## HTTP Communication

HttpClientService provides centralized backend communication.

Requests use a configured API base URL and include credentials so browser cookies can accompany requests.

The HTTP interceptor:

- Includes credentials.
- Configures JSON request headers.
- Attempts refresh following unauthorized responses.
- Retries the original request after successful refresh.
- Avoids recursively refreshing the refresh endpoint.
- Redirects to login when refresh fails outside public routes.

## Route Protection

The frontend implements:

- AuthGuard for authenticated routes.
- AuthRedirectGuard for authentication-page navigation.
- GuestGuard for guest-oriented routes.

Frontend guards improve navigation behavior but do not replace server-side authorization.

## Authentication Tokens

Access and refresh tokens are transported using browser cookies.

The frontend does not need to persist these tokens in localStorage.

The backend sets these cookies as HttpOnly, so frontend code cannot read them.

## Current Interfaces

- Registration.
- Login.
- MFA verification.
- Password recovery.
- Dashboard application shell.
- Projects, members and settings navigation.

The presence of a frontend route does not imply that its corresponding business functionality is complete.

## Current Limitations

Concurrent unauthorized responses can independently trigger token refresh.

Although a separate TokenRefreshService exists, it is not used by the active HTTP interceptor to coordinate refresh requests.

Workspace-facing functionality remains under development.

## Future Improvements

- Centralized single-flight token refresh.
- Complete organization management interfaces.
- Consistent API error mapping.
- Improved frontend integration testing.
- Organization-scoped navigation and permissions.