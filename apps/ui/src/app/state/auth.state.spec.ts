import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { Subject, throwError } from 'rxjs';

import { AuthState } from './auth.state';
import { AuthService } from '../service/auth.service';

describe('AuthState.logout', () => {
  const authService = { logout: vi.fn() };
  let state: AuthState;

  beforeEach(() => {
    vi.resetAllMocks();
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: AuthService, useValue: authService }],
    });
    state = TestBed.inject(AuthState);
    vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    state.setUser({ id: 'u1', email: 'me@acme.test' });
  });

  it('sends one sign-out request at a time and reports it as pending', () => {
    const response = new Subject<unknown>();
    authService.logout.mockReturnValue(response);

    state.logout();
    state.logout();

    expect(authService.logout).toHaveBeenCalledTimes(1);
    expect(state.signingOut()).toBe(true);

    response.next({});
    expect(state.signingOut()).toBe(false);
    expect(state.isAuthenticated()).toBe(false);
  });

  it('never stays pending when the backend sign-out fails', () => {
    authService.logout.mockReturnValue(throwError(() => ({ status: 500 })));

    state.logout();

    expect(state.signingOut()).toBe(false);
    expect(state.isAuthenticated()).toBe(false);
    expect(TestBed.inject(Router).navigateByUrl).toHaveBeenCalledWith('/login', { replaceUrl: true });
  });
});
