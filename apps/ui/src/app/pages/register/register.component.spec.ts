import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { of, throwError } from 'rxjs';

import { RegisterComponent } from './register.component';
import { AuthService } from '../../service/auth.service';
import { AuthState } from '../../state/auth.state';

describe('RegisterComponent invitation context', () => {
  const authService = { register: vi.fn() };
  const authState = { setUser: vi.fn() };
  const returnTo = '/accept-invitation?token=abc';

  const create = () => {
    TestBed.configureTestingModule({
      imports: [RegisterComponent],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: authService },
        { provide: AuthState, useValue: authState },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { queryParamMap: convertToParamMap({ returnTo, email: 'new@acme.test' }) },
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(RegisterComponent);
    const router = TestBed.inject(Router);
    vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
    fixture.detectChanges();
    const component = fixture.componentInstance as any;
    component.form.setValue({ password: 'pw', username: '', firstName: ' Ada ', lastName: 'L' });
    return { fixture, router, component };
  };

  beforeEach(() => vi.resetAllMocks());

  it('registers the invited email without a username and returns to the invitation', () => {
    const { component, router } = create();
    authService.register.mockReturnValue(of({ data: { id: 'u1', email: 'new@acme.test' } }));

    component.onSubmit();

    expect(authService.register).toHaveBeenCalledWith({
      email: 'new@acme.test',
      password: 'pw',
      firstName: 'Ada',
      lastName: 'L',
    });
    expect(router.navigateByUrl).toHaveBeenCalledWith(returnTo);
  });

  it('rejects whitespace-only names before calling the backend', () => {
    const { component } = create();
    component.form.controls.firstName.setValue('   ');

    component.onSubmit();

    expect(authService.register).not.toHaveBeenCalled();
  });

  it('offers sign-in when the account already exists', () => {
    const { component, fixture } = create();
    authService.register.mockReturnValue(
      throwError(() => ({ status: 409, error: { code: 'USER_ALREADY_EXISTS', message: 'exists' } })),
    );

    component.onSubmit();
    fixture.detectChanges();

    expect(component.accountExists).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('Please sign in to continue');
    const signIn: HTMLAnchorElement = fixture.nativeElement.querySelector('a[href^="/login"]');
    expect(signIn.getAttribute('href')).toContain('returnTo=');
  });

  it('shows backend field validation messages', () => {
    const { component } = create();
    authService.register.mockReturnValue(
      throwError(() => ({
        status: 400,
        error: { code: 'VALIDATION_ERROR', data: { username: ['Too small'] } },
      })),
    );

    component.onSubmit();

    expect(component.errorMessage).toBe('username: Too small');
  });
});
