import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, ParamMap, provideRouter, Router } from '@angular/router';
import { BehaviorSubject, of, throwError } from 'rxjs';

import { AcceptInvitationComponent } from './accept-invitation.component';
import { InvitationService } from '../../service/invitation.service';
import { AuthService } from '../../service/auth.service';
import { AuthState } from '../../state/auth.state';
import { InvitationContext } from '../../interfaces/invitation.interface';

const signedInContext: InvitationContext = {
  invitationId: 'inv-1',
  email: 'bob@acme.test',
  organization: { id: 'org-1', name: 'Acme' },
  expiresAt: '2027-01-01T00:00:00Z',
  authenticated: true,
  emailMatches: true,
  currentUserEmail: 'bob@acme.test',
};

describe('AcceptInvitationComponent', () => {
  const invitationService = { getInvitationContext: vi.fn(), acceptInvitation: vi.fn() };
  const authState = { logout: vi.fn() };
  let queryParams: BehaviorSubject<ParamMap>;

  const create = () => {
    TestBed.configureTestingModule({
      imports: [AcceptInvitationComponent],
      providers: [
        provideRouter([]),
        { provide: InvitationService, useValue: invitationService },
        { provide: AuthService, useValue: { checkUserExists: vi.fn() } },
        { provide: AuthState, useValue: authState },
        { provide: ActivatedRoute, useValue: { queryParamMap: queryParams } },
      ],
    });
    vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const fixture = TestBed.createComponent(AcceptInvitationComponent);
    fixture.detectChanges();
    return fixture;
  };

  const query = (fixture: { nativeElement: HTMLElement }, testId: string) =>
    fixture.nativeElement.querySelector(`[data-testid="${testId}"]`) as HTMLElement | null;

  beforeEach(() => {
    vi.resetAllMocks();
    queryParams = new BehaviorSubject(convertToParamMap({ token: 'token-a' }));
    invitationService.getInvitationContext.mockReturnValue(of({ success: true, data: signedInContext }));
  });

  it('shows the signed-in email and accepts on click', () => {
    invitationService.acceptInvitation.mockReturnValue(
      of({ success: true, data: { membershipId: 'm', organizationId: 'org-1', alreadyAccepted: false } }),
    );
    const fixture = create();

    expect(fixture.nativeElement.textContent).toContain('bob@acme.test');
    query(fixture, 'accept-button')!.click();

    expect(invitationService.acceptInvitation).toHaveBeenCalledWith('token-a');
  });

  it('shows the projection message and lets the user retry manually', async () => {
    const message =
      'Please try again in a few moments. If the issue persists, please contact your administrator.';
    invitationService.acceptInvitation.mockReturnValue(
      throwError(() => ({ status: 409, error: { code: 'USER_PROJECTION_UNAVAILABLE', message } })),
    );
    const fixture = create();

    query(fixture, 'accept-button')!.click();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(query(fixture, 'accept-error')!.textContent).toContain(message);
    expect(query(fixture, 'accept-button')!.textContent).toContain('Try again');
    expect(invitationService.acceptInvitation).toHaveBeenCalledTimes(1);

    query(fixture, 'accept-button')!.click();
    expect(invitationService.acceptInvitation).toHaveBeenCalledTimes(2);
  });

  it('offers switching to the invited account on mismatch', () => {
    invitationService.getInvitationContext.mockReturnValue(
      of({
        success: true,
        data: { ...signedInContext, emailMatches: false, currentUserEmail: 'mallory@evil.test' },
      }),
    );
    const fixture = create();

    expect(query(fixture, 'accept-button')).toBeNull();
    query(fixture, 'switch-account')!.click();

    expect(authState.logout).toHaveBeenCalledWith(expect.stringContaining('/login?returnTo='));
  });

  it('reloads the invitation when the token in the URL changes', async () => {
    const fixture = create();

    queryParams.next(convertToParamMap({ token: 'token-b' }));
    fixture.detectChanges();
    await fixture.whenStable();

    expect(invitationService.getInvitationContext).toHaveBeenLastCalledWith('token-b');
  });

  it('renders backend errors such as revoked invitations', async () => {
    invitationService.getInvitationContext.mockReturnValue(
      throwError(() => ({ status: 410, error: { code: 'INVITATION_REVOKED', message: 'This invitation has been revoked.' } })),
    );
    const fixture = create();
    await fixture.whenStable();

    expect(fixture.nativeElement.textContent).toContain('This invitation has been revoked.');
  });
});
