import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter, Router } from '@angular/router';
import { of, throwError } from 'rxjs';

import { httpInterceptor } from './httpInterceptor';
import { AuthService } from '../service/auth.service';
import { AuthState } from '../state/auth.state';

describe('httpInterceptor', () => {
  let http: HttpClient;
  let backend: HttpTestingController;
  let router: Router;
  const authService = { refreshToken: vi.fn() };
  const authState = { clear: vi.fn() };

  const ACCEPT_URL = 'http://localhost:3002/invitation/accept';

  beforeEach(() => {
    vi.resetAllMocks();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(withInterceptors([httpInterceptor])),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: authService },
        { provide: AuthState, useValue: authState },
      ],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockResolvedValue(true);
    Object.defineProperty(router, 'url', { get: () => '/accept-invitation?token=secret' });
  });

  afterEach(() => backend.verify());

  const send = () => {
    const result: { value?: unknown; error?: any } = {};
    http.post(ACCEPT_URL, { token: 'secret' }).subscribe({
      next: (value) => (result.value = value),
      error: (error) => (result.error = error),
    });
    return result;
  };

  it('passes a business error of the retried request to the caller without ending the session', () => {
    authService.refreshToken.mockReturnValue(of({ success: true }));
    const result = send();

    backend.expectOne(ACCEPT_URL).flush({}, { status: 401, statusText: 'Unauthorized' });
    backend
      .expectOne(ACCEPT_URL)
      .flush(
        { code: 'USER_PROJECTION_UNAVAILABLE', message: 'Please try again in a few moments.' },
        { status: 409, statusText: 'Conflict' },
      );

    expect(result.error.status).toBe(409);
    expect(result.error.error.code).toBe('USER_PROJECTION_UNAVAILABLE');
    expect(authState.clear).not.toHaveBeenCalled();
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('returns the retried response after a successful refresh', () => {
    authService.refreshToken.mockReturnValue(of({ success: true }));
    const result = send();

    backend.expectOne(ACCEPT_URL).flush({}, { status: 401, statusText: 'Unauthorized' });
    backend.expectOne(ACCEPT_URL).flush({ success: true });

    expect(result.value).toEqual({ success: true });
  });

  it('clears auth state and redirects with returnTo when the refresh is rejected', () => {
    authService.refreshToken.mockReturnValue(throwError(() => ({ status: 401 })));
    const result = send();

    backend.expectOne(ACCEPT_URL).flush({}, { status: 401, statusText: 'Unauthorized' });

    expect(result.error.status).toBe(401);
    expect(authState.clear).toHaveBeenCalledOnce();
    expect(router.navigate).toHaveBeenCalledWith(['/login'], {
      replaceUrl: true,
      queryParams: { returnTo: '/accept-invitation?token=secret' },
    });
  });

  it('keeps the session when the refresh fails for a network or server reason', () => {
    authService.refreshToken.mockReturnValue(throwError(() => ({ status: 0 })));
    send();

    backend.expectOne(ACCEPT_URL).flush({}, { status: 401, statusText: 'Unauthorized' });

    expect(authState.clear).not.toHaveBeenCalled();
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('does not try to refresh for a wrong password on login', () => {
    const url = 'http://localhost:3001/auth/login';
    let error: any;
    http.post(url, {}).subscribe({ error: (e) => (error = e) });

    backend.expectOne(url).flush({ code: 'INVALID_CREDENTIALS' }, { status: 401, statusText: 'Unauthorized' });

    expect(error.error.code).toBe('INVALID_CREDENTIALS');
    expect(authService.refreshToken).not.toHaveBeenCalled();
    expect(authState.clear).not.toHaveBeenCalled();
  });

  it('never logs request URLs (they can carry invitation tokens)', () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => undefined),
    );
    authService.refreshToken.mockReturnValue(throwError(() => ({ status: 401 })));

    http.get('http://localhost:3002/invitation/accept-context?token=secret').subscribe({ error: () => undefined });
    backend
      .expectOne('http://localhost:3002/invitation/accept-context?token=secret')
      .flush({}, { status: 401, statusText: 'Unauthorized' });

    for (const spy of spies) {
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    }
  });
});
