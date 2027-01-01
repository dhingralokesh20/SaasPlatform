import { CanActivateFn, Router } from '@angular/router';
import { inject } from '@angular/core';

import { AuthState } from '../state/auth.state';

export const authGuard: CanActivateFn = (_route, state) => {
  const authState = inject(AuthState);
  const router = inject(Router);

  if (authState.isAuthenticated()) {
    return true;
  }

  // Bring the user back to the page they asked for after signing in.
  return router.createUrlTree(['/login'], {
    queryParams: state.url && state.url !== '/' ? { returnTo: state.url } : {},
  });
};
