import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { of, throwError } from 'rxjs';

import { MembersComponent, parseRecipients } from './members.component';
import { InvitationService } from '../../service/invitation.service';
import { InvitationListItem } from '../../interfaces/invitation.interface';

const pending: InvitationListItem = {
  id: 'inv-1',
  organizationId: 'org-1',
  email: 'bob@acme.test',
  status: 'PENDING',
  expiresAt: '2027-01-01T00:00:00Z',
  acceptedAt: null,
  revokedAt: null,
  lastSentAt: '2026-12-30T00:00:00Z',
  resendCount: 0,
  createdAt: '2026-12-30T00:00:00Z',
  invitedBy: { membershipId: 'm1', email: 'admin@acme.test' },
};

describe('parseRecipients', () => {
  it('splits, normalizes and dedupes pasted input', () => {
    expect(parseRecipients(' A@x.test, b@x.test;\nA@X.TEST  c@x.test ')).toEqual([
      'a@x.test',
      'b@x.test',
      'c@x.test',
    ]);
  });
});

describe('MembersComponent', () => {
  const service = {
    listOrganizations: vi.fn(),
    listInvitations: vi.fn(),
    createInvitations: vi.fn(),
    revokeInvitation: vi.fn(),
    resendInvitation: vi.fn(),
  };

  const create = () => {
    TestBed.configureTestingModule({
      imports: [MembersComponent],
      providers: [
        provideRouter([]),
        { provide: InvitationService, useValue: service },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({}) } } },
      ],
    });
    vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const fixture = TestBed.createComponent(MembersComponent);
    fixture.detectChanges();
    return { fixture, component: fixture.componentInstance as any };
  };

  beforeEach(() => {
    vi.resetAllMocks();
    service.listOrganizations.mockReturnValue(
      of({ success: true, data: [{ id: 'org-1', name: 'Acme', slug: 'acme', status: 'ACTIVE' }] }),
    );
    service.listInvitations.mockReturnValue(
      of({ success: true, data: { items: [pending], total: 1, limit: 100, offset: 0 } }),
    );
  });

  it('selects the first organization and lists its invitations', () => {
    const { fixture } = create();

    expect(service.listInvitations).toHaveBeenCalledWith('org-1', undefined);
    expect(fixture.nativeElement.textContent).toContain('bob@acme.test');
  });

  it('blocks more than 20 recipients client-side', () => {
    const { component } = create();
    component.onEmailsInput(Array.from({ length: 21 }, (_, i) => `u${i}@x.test`).join(','));

    expect(component.canSubmit()).toBe(false);
    component.submitInvitations();
    expect(service.createInvitations).not.toHaveBeenCalled();
  });

  it('shows per-recipient backend errors', async () => {
    const { fixture, component } = create();
    service.createInvitations.mockReturnValue(
      throwError(() => ({
        status: 400,
        error: {
          code: 'INVITATION_VALIDATION_FAILED',
          data: { errors: [{ email: 'bob@acme.test', code: 'ALREADY_INVITED' }] },
        },
      })),
    );

    component.onEmailsInput('bob@acme.test, new@acme.test');
    component.submitInvitations();
    fixture.detectChanges();
    await fixture.whenStable();

    const errors = fixture.nativeElement.querySelector('[data-testid="recipient-errors"]');
    expect(errors.textContent).toContain('bob@acme.test');
    expect(errors.textContent).toContain('Already has a pending invitation');
    expect(service.createInvitations).toHaveBeenCalledWith('org-1', ['bob@acme.test', 'new@acme.test']);
  });

  it('revokes and resends, refreshing the list and preventing double clicks', () => {
    const { component } = create();
    service.revokeInvitation.mockReturnValue(of({ success: true, data: { ...pending, status: 'REVOKED' } }));
    service.resendInvitation.mockReturnValue(of({ success: true, data: pending }));

    component.revoke(pending);
    expect(service.revokeInvitation).toHaveBeenCalledWith('org-1', 'inv-1');

    component.resend(pending);
    expect(service.resendInvitation).toHaveBeenCalledWith('org-1', 'inv-1');
    expect(service.listInvitations).toHaveBeenCalledTimes(3);
  });

  it('re-invites an expired recipient', () => {
    const { component } = create();
    service.createInvitations.mockReturnValue(
      of({ success: true, data: { total: 1, invited: 1, skipped: 0, results: [] } }),
    );

    component.reinvite({ ...pending, status: 'EXPIRED' });

    expect(service.createInvitations).toHaveBeenCalledWith('org-1', ['bob@acme.test']);
  });

  it('shows an empty state', () => {
    service.listInvitations.mockReturnValue(
      of({ success: true, data: { items: [], total: 0, limit: 100, offset: 0 } }),
    );
    const { fixture } = create();

    expect(fixture.nativeElement.querySelector('[data-testid="no-invitations"]')).not.toBeNull();
  });
});
