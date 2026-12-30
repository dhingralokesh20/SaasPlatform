import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { of } from 'rxjs';

import { LoginComponent } from './login.component';
import { AuthService } from '../../service/auth.service';
import { AuthState } from '../../state/auth.state';

describe('LoginComponent invitation context', () => {
  const authService = {
    login: vi.fn(),
    verifyMFA: vi.fn(),
    resendMFAOtp: vi.fn(),
    me: vi.fn(),
  };
  const authState = { setUser: vi.fn() };

  const create = (queryParams: Record<string, string>) => {
    TestBed.configureTestingModule({
      imports: [LoginComponent],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: authService },
        { provide: AuthState, useValue: authState },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { queryParamMap: convertToParamMap(queryParams) } },
        },
      ],
    });
    const fixture = TestBed.createComponent(LoginComponent);
    const router = TestBed.inject(Router);
    vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
    fixture.detectChanges();
    return { fixture, router, component: fixture.componentInstance as any };
  };

  const returnTo = '/accept-invitation?token=abc';

  beforeEach(() => {
    vi.resetAllMocks();
    authService.me.mockReturnValue(of({ id: 'u1', email: 'bob@acme.test' }));
  });

  it('prefills the invited email and explains the invitation', () => {
    const { fixture, component } = create({ returnTo, email: 'bob@acme.test' });

    expect(component.form.controls.email.value).toBe('bob@acme.test');
    expect(fixture.nativeElement.querySelector('[data-testid="invitation-notice"]')).not.toBeNull();
  });

  it('returns to the invitation after a password-only login', () => {
    const { component, router } = create({ returnTo, email: 'bob@acme.test' });
    authService.login.mockReturnValue(of({ data: { requiresMfa: false } }));

    component.form.controls.password.setValue('secret');
    component.onSubmit();

    expect(router.navigateByUrl).toHaveBeenCalledWith(returnTo);
  });

  it('keeps the invitation through the MFA step', () => {
    vi.useFakeTimers();
    try {
      const { component, router } = create({ returnTo, email: 'bob@acme.test' });
      authService.login.mockReturnValue(of({ data: { requiresMfa: true, challengeId: 'ch-1' } }));
      authService.verifyMFA.mockReturnValue(of({ data: {} }));

      component.form.controls.password.setValue('secret');
      component.onSubmit();
      expect(component.showOtpChallenge).toBe(true);

      component.onVerifyOtp('123456');
      vi.advanceTimersByTime(1000);

      expect(authService.verifyMFA).toHaveBeenCalledWith({ challengeId: 'ch-1', otp: '123456' });
      expect(router.navigateByUrl).toHaveBeenCalledWith(returnTo);
    } finally {
      vi.useRealTimers();
    }
  });

  it('ignores an external returnTo', () => {
    const { component, router } = create({ returnTo: 'https://evil.test/phish' });
    authService.login.mockReturnValue(of({ data: { requiresMfa: false } }));

    component.form.controls.email.setValue('bob@acme.test');
    component.form.controls.password.setValue('secret');
    component.onSubmit();

    expect(router.navigateByUrl).toHaveBeenCalledWith('/dashboard');
  });
});
