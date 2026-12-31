import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';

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

    expect(service.listInvitations).toHaveBeenCalledWith('org-1', undefined, { limit: 20, offset: 0 });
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

  describe('pagination', () => {
    const page = (offset: number, total: number, count = 20) => ({
      success: true,
      data: {
        items: Array.from({ length: count }, (_, i) => ({ ...pending, id: `inv-${offset + i}` })),
        total,
        limit: 20,
        offset,
      },
    });

    it('pages through the backend with limit/offset and shows the range', () => {
      service.listInvitations.mockImplementation((_org, _status, { offset }) =>
        of(page(offset, 45, offset === 40 ? 5 : 20)),
      );
      const { fixture, component } = create();
      const pager = () => fixture.nativeElement.querySelector('[data-testid="pager"]').textContent;

      expect(pager()).toContain('Showing 1–20 of 45');
      expect(component.hasPreviousPage()).toBe(false);

      component.nextPage();
      component.nextPage();
      fixture.detectChanges();

      expect(service.listInvitations).toHaveBeenLastCalledWith('org-1', undefined, { limit: 20, offset: 40 });
      expect(pager()).toContain('Showing 41–45 of 45');
      expect(component.hasNextPage()).toBe(false);

      component.previousPage();
      expect(service.listInvitations).toHaveBeenLastCalledWith('org-1', undefined, { limit: 20, offset: 20 });
    });

    it('returns to the first page when the filter changes', () => {
      service.listInvitations.mockImplementation((_org, _status, { offset }) => of(page(offset, 45)));
      const { component } = create();
      component.nextPage();

      component.setStatusFilter('PENDING');

      expect(service.listInvitations).toHaveBeenLastCalledWith('org-1', 'PENDING', { limit: 20, offset: 0 });
    });

    it('steps back when a mutation empties the current page', () => {
      service.listInvitations.mockImplementation((_org, _status, { offset }) => of(page(offset, 21, offset === 20 ? 1 : 20)));
      const { component } = create();
      component.nextPage();

      // The only row on page 2 was revoked: page 2 is now empty.
      service.listInvitations.mockImplementation((_org, _status, { offset }) =>
        of(offset === 20 ? page(20, 20, 0) : page(0, 20)),
      );
      service.revokeInvitation.mockReturnValue(of({ success: true, data: pending }));
      component.revoke({ ...pending, id: 'inv-20' });

      expect(service.listInvitations).toHaveBeenLastCalledWith('org-1', undefined, { limit: 20, offset: 0 });
      expect(component.offset()).toBe(0);
    });
  });

  describe('organization switches', () => {
    beforeEach(() => {
      service.listOrganizations.mockReturnValue(
        of({
          success: true,
          data: [
            { id: 'org-1', name: 'Acme', slug: 'acme', status: 'ACTIVE' },
            { id: 'org-2', name: 'Beta', slug: 'beta', status: 'ACTIVE' },
          ],
        }),
      );
    });

    it('discards the unsent email draft', () => {
      const { component } = create();
      component.onEmailsInput('secret-recipient@acme.test');

      component.selectOrganization('org-2');

      expect(component.emailsInput()).toBe('');
    });

    it('ignores a row mutation response that arrives after switching', () => {
      const { component } = create();
      const response = new Subject<unknown>();
      service.resendInvitation.mockReturnValue(response);

      component.resend(pending);
      expect(component.isBusy(pending.id)).toBe(true);

      component.selectOrganization('org-2');
      const listCalls = service.listInvitations.mock.calls.length;
      response.next({ success: true, data: pending });

      expect(component.rowMessage()).toBeNull();
      expect(component.isBusy(pending.id)).toBe(false);
      expect(service.listInvitations.mock.calls.length).toBe(listCalls);
      expect(service.listInvitations).toHaveBeenLastCalledWith('org-2', undefined, { limit: 20, offset: 0 });
    });

    it('does not let a stale create response clear the new draft or show success', () => {
      const { component } = create();
      const response = new Subject<unknown>();
      service.createInvitations.mockReturnValue(response);

      component.onEmailsInput('old@acme.test');
      component.submitInvitations();
      component.selectOrganization('org-2');
      component.onEmailsInput('new@beta.test');

      response.next({ success: true, data: { total: 1, invited: 1, skipped: 0, results: [] } });
      response.error({ error: { code: 'INVITATION_VALIDATION_FAILED', data: { errors: [{ email: 'old@acme.test', code: 'ALREADY_INVITED' }] } } });

      expect(component.emailsInput()).toBe('new@beta.test');
      expect(component.submitSuccess()).toBeNull();
      expect(component.recipientErrors()).toEqual([]);
      expect(component.submitting()).toBe(false);
    });
  });
});
