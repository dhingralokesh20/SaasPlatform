import { TestBed } from '@angular/core/testing';
import {
  ActivatedRouteSnapshot,
  convertToParamMap,
  provideRouter,
  Router,
  RouterStateSnapshot,
  UrlTree,
} from '@angular/router';

import { authGuard } from './auth.guard';
import { authRedirectGuard } from './auth-redirect.guard';
import { AuthState } from '../state/auth.state';

describe('auth guards', () => {
  let authenticated = false;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AuthState, useValue: { isAuthenticated: () => authenticated } },
      ],
    });
  });

  const run = (guard: typeof authGuard, query: Record<string, string>, url: string) =>
    TestBed.runInInjectionContext(() =>
      guard(
        { queryParamMap: convertToParamMap(query) } as ActivatedRouteSnapshot,
        { url } as RouterStateSnapshot,
      ),
    ) as UrlTree | boolean;

  it('sends anonymous users to login with the requested page as returnTo', () => {
    authenticated = false;
    const tree = run(authGuard, {}, '/members?organizationId=o1') as UrlTree;

    expect(TestBed.inject(Router).serializeUrl(tree)).toBe(
      '/login?returnTo=%2Fmembers%3ForganizationId%3Do1',
    );
  });

  it('sends signed-in users on /login to a safe returnTo', () => {
    authenticated = true;
    const router = TestBed.inject(Router);

    const tree = run(authRedirectGuard, { returnTo: '/accept-invitation?token=t' }, '/login') as UrlTree;
    expect(router.serializeUrl(tree)).toBe('/accept-invitation?token=t');

    const unsafe = run(authRedirectGuard, { returnTo: '//evil.test' }, '/login') as UrlTree;
    expect(router.serializeUrl(unsafe)).toBe('/dashboard');
  });
});
