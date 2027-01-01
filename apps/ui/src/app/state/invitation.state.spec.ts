import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { Subject, of, throwError } from 'rxjs';

import { InvitationState } from './invitation.state';
import { AuthState } from './auth.state';
import { InvitationService } from '../service/invitation.service';
import { AuthService } from '../service/auth.service';
import { InvitationContext } from '../interfaces/invitation.interface';

const context = (overrides: Partial<InvitationContext> = {}): InvitationContext => ({
  invitationId: 'inv-1',
  email: 'bob@acme.test',
  organization: { id: 'org-1', name: 'Acme' },
  expiresAt: '2027-01-01T00:00:00Z',
  authenticated: true,
  emailMatches: true,
  currentUserEmail: 'bob@acme.test',
  ...overrides,
});

const projectionUnavailable = {
  status: 409,
  error: {
    success: false,
    code: 'USER_PROJECTION_UNAVAILABLE',
    message:
      'Please try again in a few moments. If the issue persists, please contact your administrator.',
  },
};

describe('InvitationState', () => {
  let state: InvitationState;
  let router: Router;
  const invitationService = {
    getInvitationContext: vi.fn(),
    acceptInvitation: vi.fn(),
  };
  const authService = { checkUserExists: vi.fn() };
  const authState = { logout: vi.fn() };

  const latest = <T>(source: { subscribe: (fn: (v: T) => void) => { unsubscribe(): void } }) => {
    let value!: T;
    source.subscribe((v) => (value = v)).unsubscribe();
    return value;
  };

  beforeEach(() => {
    vi.resetAllMocks();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: InvitationService, useValue: invitationService },
        { provide: AuthService, useValue: authService },
        { provide: AuthState, useValue: authState },
      ],
    });
    state = TestBed.inject(InvitationState);
    router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockResolvedValue(true);
    invitationService.getInvitationContext.mockReturnValue(of({ success: true, data: context() }));
  });

  it('clears the previous invitation when a new token is opened', () => {
    const slow = new Subject<unknown>();
    invitationService.getInvitationContext.mockReturnValueOnce(slow);
    state.validateInvitation('token-a');

    invitationService.getInvitationContext.mockReturnValueOnce(
      of({ success: true, data: context({ organization: { id: 'org-2', name: 'Beta' } }) }),
    );
    state.validateInvitation('token-b');

    // A late response for the old link must not overwrite the new one.
    slow.next({ success: true, data: context() });

    expect(latest(state.context$)?.organization.name).toBe('Beta');
  });

  it('accepts and navigates to the dashboard for the organization', () => {
    state.validateInvitation('token-a');
    invitationService.acceptInvitation.mockReturnValue(
      of({ success: true, data: { membershipId: 'm1', organizationId: 'org-1', alreadyAccepted: false } }),
    );

    state.acceptInvitation();

    expect(invitationService.acceptInvitation).toHaveBeenCalledWith('token-a');
    expect(router.navigate).toHaveBeenCalledWith(['/dashboard'], {
      replaceUrl: true,
      queryParams: { organizationId: 'org-1', joined: 'Acme' },
    });
  });

  it('ignores a second accept while one is in flight', () => {
    state.validateInvitation('token-a');
    invitationService.acceptInvitation.mockReturnValue(new Subject());

    state.acceptInvitation();
    state.acceptInvitation();

    expect(invitationService.acceptInvitation).toHaveBeenCalledTimes(1);
  });

  it('shows the backend projection message, marks it retryable and never retries on its own', () => {
    vi.useFakeTimers();
    try {
      state.validateInvitation('token-a');
      invitationService.acceptInvitation.mockReturnValue(throwError(() => projectionUnavailable));

      state.acceptInvitation();
      vi.advanceTimersByTime(60_000);

      expect(invitationService.acceptInvitation).toHaveBeenCalledTimes(1);
      expect(latest(state.acceptError$)).toEqual({
        code: 'USER_PROJECTION_UNAVAILABLE',
        message: projectionUnavailable.error.message,
        retryable: true,
      });
      expect(router.navigate).not.toHaveBeenCalled();

      // Manual retry.
      invitationService.acceptInvitation.mockReturnValue(
        of({ success: true, data: { membershipId: 'm1', organizationId: 'org-1', alreadyAccepted: false } }),
      );
      state.acceptInvitation();
      expect(latest(state.acceptError$)).toBeNull();
      expect(router.navigate).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['INVITATION_EMAIL_MISMATCH', 403],
    ['PLATFORM_USER_INACTIVE', 403],
    ['INVITATION_REVOKED', 410],
  ])('reports %s as a non-retryable error', (code, status) => {
    state.validateInvitation('token-a');
    invitationService.acceptInvitation.mockReturnValue(
      throwError(() => ({ status, error: { code, message: `msg ${code}` } })),
    );

    state.acceptInvitation();

    expect(latest(state.acceptError$)).toEqual({ code, message: `msg ${code}`, retryable: false });
  });

  it('routes existing accounts to login and new ones to register, keeping the invitation', () => {
    invitationService.getInvitationContext.mockReturnValue(
      of({ success: true, data: context({ authenticated: false, emailMatches: false }) }),
    );
    state.validateInvitation('tok/en');

    authService.checkUserExists.mockReturnValueOnce(of({ success: true, data: { exists: true } }));
    state.continueToAuth();
    expect(router.navigate).toHaveBeenLastCalledWith(['/login'], {
      queryParams: { returnTo: '/accept-invitation?token=tok%2Fen', email: 'bob@acme.test' },
    });

    authService.checkUserExists.mockReturnValueOnce(of({ success: true, data: { exists: false } }));
    state.continueToAuth();
    expect(router.navigate).toHaveBeenLastCalledWith(['/register'], {
      queryParams: { returnTo: '/accept-invitation?token=tok%2Fen', email: 'bob@acme.test' },
    });
  });

  it('switches account by signing out to a login URL that returns to the invitation', () => {
    invitationService.getInvitationContext.mockReturnValue(
      of({ success: true, data: context({ emailMatches: false, currentUserEmail: 'mallory@evil.test' }) }),
    );
    state.validateInvitation('token-a');

    state.switchAccount();

    const url = authState.logout.mock.calls[0][0] as string;
    const tree = router.parseUrl(url);
    expect(tree.root.children['primary'].segments[0].path).toBe('login');
    expect(tree.queryParams).toEqual({
      returnTo: '/accept-invitation?token=token-a',
      email: 'bob@acme.test',
    });
  });
});
