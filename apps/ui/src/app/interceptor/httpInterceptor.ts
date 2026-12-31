import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, switchMap, throwError } from 'rxjs';

import { httpStatusCodes } from '../constants/statusCodes';
import { AuthService } from '../service/auth.service';
import { AuthState } from '../state/auth.state';

const REFRESH_TOKEN_ENDPOINT = '/auth/refreshToken';

// Endpoints whose 401 is a business answer (wrong password, invalid OTP or
// MFA challenge), not an expired access token: never refresh for them.
const NO_REFRESH_ENDPOINTS = [
  REFRESH_TOKEN_ENDPOINT,
  '/auth/login',
  '/auth/register',
  '/auth/verifyMFA',
  '/auth/resendMFA',
];

const publicRoutes = [
  '/login',
  '/register',
  '/forgot-password',
  '/reset-password',
];

// Refresh answers that mean the session is really gone. Network errors and
// 5xx leave the session untouched: the user may still be signed in.
const SESSION_ENDED_STATUSES = [httpStatusCodes.UNAUTHORIZED, httpStatusCodes.FORBIDDEN];

export const httpInterceptor: HttpInterceptorFn = (req, next) => {
  const router = inject(Router);
  const authService = inject(AuthService);
  const authState = inject(AuthState);

  const skipRefresh = NO_REFRESH_ENDPOINTS.some((endpoint) => req.url.includes(endpoint));

  const modifiedReq = req.clone({
    withCredentials: true,
    setHeaders: req.headers.has('Content-Type')
      ? {}
      : {
          'Content-Type': 'application/json',
        },
  });

  return next(modifiedReq).pipe(
    catchError((error: HttpErrorResponse) => {
      if (error.status !== httpStatusCodes.UNAUTHORIZED || skipRefresh) {
        return throwError(() => error);
      }

      return authService.refreshToken().pipe(
        // Only failures of the refresh call itself are handled here; the
        // retried request below sits outside this catchError, so its own
        // errors (409, 403, ...) reach the caller unchanged.
        catchError((refreshError: HttpErrorResponse) => {
          if (SESSION_ENDED_STATUSES.includes(refreshError.status)) {
            authState.clear();

            if (!publicRoutes.some((route) => router.url.startsWith(route))) {
              // Keep the current page (e.g. an invitation link) so the user
              // returns to it after signing in again.
              const returnTo = router.url && router.url !== '/' ? router.url : null;

              router.navigate(['/login'], {
                replaceUrl: true,
                queryParams: returnTo ? { returnTo } : {},
              });
            }
          }

          return throwError(() => refreshError);
        }),
        switchMap(() => next(modifiedReq)),
      );
    }),
  );
};
