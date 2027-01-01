import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';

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

  it('offers registration only with a complete invitation context', () => {
    const plain = create({});
    expect(plain.fixture.nativeElement.querySelector('[data-testid="register-link"]')).toBeNull();
    expect(plain.fixture.nativeElement.querySelector('a[href^="/register"]')).toBeNull();
    TestBed.resetTestingModule();

    const noEmail = create({ returnTo });
    expect(noEmail.fixture.nativeElement.querySelector('a[href^="/register"]')).toBeNull();
    TestBed.resetTestingModule();

    const invited = create({ returnTo, email: 'bob@acme.test' });
    const link: HTMLAnchorElement = invited.fixture.nativeElement.querySelector('a[href^="/register"]');
    const params = new URL(link.getAttribute('href')!, 'http://app.test').searchParams;
    expect(params.get('email')).toBe('bob@acme.test');
    expect(params.get('returnTo')).toBe(returnTo);
  });

  it('never logs credentials, OTPs or authentication responses', () => {
    vi.useFakeTimers();
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => undefined),
    );
    try {
      const { component } = create({ returnTo, email: 'bob@acme.test' });
      authService.login.mockReturnValue(of({ data: { requiresMfa: true, challengeId: 'challenge-secret' } }));
      authService.verifyMFA.mockReturnValue(of({ data: { id: 'u1', email: 'bob@acme.test' } }));

      component.form.controls.password.setValue('P@ssw0rd!');
      component.onSubmit();
      component.onVerifyOtp('482915');
      vi.advanceTimersByTime(1000);

      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    } finally {
      spies.forEach((spy) => spy.mockRestore());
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

describe('LoginComponent pending states', () => {
  const authService = {
    login: vi.fn(),
    verifyMFA: vi.fn(),
    resendMFAOtp: vi.fn(),
    me: vi.fn(),
  };

  const create = () => {
    TestBed.configureTestingModule({
      imports: [LoginComponent],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: authService },
        { provide: AuthState, useValue: { setUser: vi.fn() } },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({}) } } },
      ],
    });
    const fixture = TestBed.createComponent(LoginComponent);
    vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    fixture.detectChanges();
    const component = fixture.componentInstance as any;
    component.form.setValue({ email: 'bob@acme.test', password: 'secret', rememberMe: false });
    return { fixture, component };
  };

  const submitButton = (fixture: { nativeElement: HTMLElement }) =>
    fixture.nativeElement.querySelector('button[type="submit"]') as HTMLButtonElement;

  beforeEach(() => vi.resetAllMocks());

  it('stays pending through the profile fetch and ignores repeated submits', () => {
    const profile = new Subject<unknown>();
    authService.login.mockReturnValue(of({ data: { requiresMfa: false } }));
    authService.me.mockReturnValue(profile);
    const { fixture, component } = create();

    component.onSubmit();
    component.onSubmit();
    fixture.detectChanges();

    expect(authService.login).toHaveBeenCalledTimes(1);
    expect(submitButton(fixture).disabled).toBe(true);
    expect(submitButton(fixture).textContent).toContain('Signing in');
  });

  it('releases the pending state when the profile fetch fails', () => {
    authService.login.mockReturnValue(of({ data: { requiresMfa: false } }));
    authService.me.mockReturnValue(throwError(() => ({ status: 500 })));
    const { fixture, component } = create();

    component.onSubmit();
    fixture.detectChanges();

    expect(component.loading).toBe(false);
    expect(submitButton(fixture).disabled).toBe(false);
    expect(fixture.nativeElement.textContent).toContain('Failed to fetch user profile.');
  });

  it('continues right after MFA success without an added delay, once', () => {
    authService.login.mockReturnValue(of({ data: { requiresMfa: true, challengeId: 'ch-1' } }));
    authService.verifyMFA.mockReturnValue(of({ data: {} }));
    authService.me.mockReturnValue(of({ id: 'u1', email: 'bob@acme.test' }));
    const { component } = create();

    component.onSubmit();
    component.onVerifyOtp('123456');
    component.onVerifyOtp('123456');

    expect(authService.verifyMFA).toHaveBeenCalledTimes(1);
    expect(authService.me).toHaveBeenCalledTimes(1);
    expect(TestBed.inject(Router).navigateByUrl).toHaveBeenCalledWith('/dashboard');
  });

  it('sends one MFA resend at a time and clears the pending state on failure', () => {
    const resend = new Subject<unknown>();
    authService.login.mockReturnValue(of({ data: { requiresMfa: true, challengeId: 'ch-1' } }));
    authService.resendMFAOtp.mockReturnValue(resend);
    const { component } = create();
    component.onSubmit();

    component.onResendOtp();
    component.onResendOtp();
    expect(authService.resendMFAOtp).toHaveBeenCalledTimes(1);
    expect(component.resendingOtp).toBe(true);

    resend.error({ error: { message: 'Too many requests' } });
    expect(component.resendingOtp).toBe(false);
  });
});
