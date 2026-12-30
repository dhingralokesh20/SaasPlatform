import { CanActivateFn, Router } from '@angular/router';
import { inject } from '@angular/core';

import { AuthState } from '../state/auth.state';
import { safeReturnTo } from '../utils/return-to';

export const authRedirectGuard: CanActivateFn = (route) => {
  const authState = inject(AuthState);
  const router = inject(Router);

  if (authState.isAuthenticated()) {
    // An already signed-in user following an invitation's login link goes
    // straight back to the invitation instead of the dashboard.
    const returnTo = safeReturnTo(route.queryParamMap.get('returnTo'));

    return router.parseUrl(returnTo ?? '/dashboard');
  }

  return true;
};
