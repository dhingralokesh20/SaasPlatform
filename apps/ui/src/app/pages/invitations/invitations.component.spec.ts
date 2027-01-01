import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';

import { InvitationsComponent, parseRecipients } from './invitations.component';
import { InvitationService } from '../../service/invitation.service';
import { OrganizationService } from '../../service/organization.service';
import { InvitationListItem } from '../../interfaces/invitation.interface';
import { AuthState } from '../../state/auth.state';
import { WorkspaceState } from '../../state/workspace.state';
import { ToastService } from '../../shared/toast/toast.service';
import { ConfirmService } from '../../shared/dialog/confirm-dialog.component';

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

describe('InvitationsComponent', () => {
  const service = {
    listInvitations: vi.fn(),
    createInvitations: vi.fn(),
    revokeInvitation: vi.fn(),
    resendInvitation: vi.fn(),
  };
  const organizationService = { listOrganizations: vi.fn() };
  const confirmService = { confirm: vi.fn() };
  let toast: ToastService;
  let workspaces: WorkspaceState;

  const create = () => {
    TestBed.configureTestingModule({
      imports: [InvitationsComponent],
      providers: [
        provideRouter([]),
        { provide: InvitationService, useValue: service },
        { provide: OrganizationService, useValue: organizationService },
        { provide: ConfirmService, useValue: confirmService },
        { provide: AuthState, useValue: { user$: new BehaviorSubject({ id: 'u1', email: 'admin@acme.test' }) } },
      ],
    });
    workspaces = TestBed.inject(WorkspaceState);
    workspaces.load();
    toast = TestBed.inject(ToastService);
    vi.spyOn(toast, 'success');
    vi.spyOn(toast, 'error');
    const fixture = TestBed.createComponent(InvitationsComponent);
    fixture.detectChanges();
    return { fixture, component: fixture.componentInstance as any };
  };

  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    organizationService.listOrganizations.mockReturnValue(
      of({ success: true, data: [{ id: 'org-1', name: 'Acme', slug: 'acme', status: 'ACTIVE' }] }),
    );
    service.listInvitations.mockReturnValue(
      of({ success: true, data: { items: [pending], total: 1, limit: 100, offset: 0 } }),
    );
  });

  it('lists the invitations of the selected workspace', () => {
    const { fixture } = create();

    expect(service.listInvitations).toHaveBeenCalledWith('org-1', undefined, { limit: 20, offset: 0 });
    expect(fixture.nativeElement.textContent).toContain('bob@acme.test');
    expect(fixture.nativeElement.textContent).toContain('Pending');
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

  it('revokes and resends, refreshing the list', () => {
    const { component } = create();
    service.revokeInvitation.mockReturnValue(of({ success: true, data: { ...pending, status: 'REVOKED' } }));
    service.resendInvitation.mockReturnValue(of({ success: true, data: pending }));

    component.revoke(pending);
    expect(service.revokeInvitation).toHaveBeenCalledWith('org-1', 'inv-1');

    component.resend(pending);
    expect(service.resendInvitation).toHaveBeenCalledWith('org-1', 'inv-1');
    expect(service.listInvitations).toHaveBeenCalledTimes(3);
    expect(toast.success).toHaveBeenCalledTimes(2);
  });

  it('prevents a double click on the same row', () => {
    const { component } = create();
    service.resendInvitation.mockReturnValue(new Subject());

    component.resend(pending);
    component.resend(pending);

    expect(service.resendInvitation).toHaveBeenCalledTimes(1);
  });

  it('revokes only after the confirmation dialog is accepted', () => {
    const { component } = create();
    service.revokeInvitation.mockReturnValue(of({ success: true, data: pending }));

    confirmService.confirm.mockReturnValueOnce(of(false));
    component.confirmRevoke(pending);
    expect(service.revokeInvitation).not.toHaveBeenCalled();

    confirmService.confirm.mockReturnValueOnce(of(true));
    component.confirmRevoke(pending);
    expect(service.revokeInvitation).toHaveBeenCalledWith('org-1', 'inv-1');
    expect(confirmService.confirm).toHaveBeenLastCalledWith(
      expect.objectContaining({ destructive: true }),
    );
  });

  it('reports a failed row action as an error toast', () => {
    const { component } = create();
    service.resendInvitation.mockReturnValue(
      throwError(() => ({ status: 410, error: { code: 'INVITATION_EXPIRED', message: 'This invitation has expired.' } })),
    );

    component.resend(pending);

    expect(toast.error).toHaveBeenCalledWith('This invitation has expired.');
    expect(component.isBusy(pending.id)).toBe(false);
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

  it('refreshes the workspace list when the backend says access was lost', async () => {
    service.listInvitations.mockReturnValue(
      throwError(() => ({ status: 403, error: { code: 'ORGANIZATION_MEMBERSHIP_NOT_FOUND', message: 'No access' } })),
    );
    const { component } = create();
    organizationService.listOrganizations.mockReturnValue(of({ success: true, data: [] }));

    component.loadInvitations();
    await Promise.resolve();

    expect(organizationService.listOrganizations).toHaveBeenCalledTimes(3);
    expect(workspaces.currentId()).toBeNull();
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

  describe('workspace switches', () => {
    beforeEach(() => {
      organizationService.listOrganizations.mockReturnValue(
        of({
          success: true,
          data: [
            { id: 'org-1', name: 'Acme', slug: 'acme', status: 'ACTIVE' },
            { id: 'org-2', name: 'Beta', slug: 'beta', status: 'ACTIVE' },
          ],
        }),
      );
    });

    it('reloads for the new workspace and discards the unsent email draft', () => {
      const { component } = create();
      component.onEmailsInput('secret-recipient@acme.test');

      workspaces.select('org-2');

      expect(component.emailsInput()).toBe('');
      expect(service.listInvitations).toHaveBeenLastCalledWith('org-2', undefined, { limit: 20, offset: 0 });
    });

    it('does not let a slow list response of the previous workspace overwrite the new one', () => {
      const slow = new Subject<unknown>();
      service.listInvitations.mockReturnValueOnce(slow);
      const { fixture, component } = create();

      workspaces.select('org-2');
      slow.next({ success: true, data: { items: [{ ...pending, email: 'stale@acme.test' }], total: 1, limit: 20, offset: 0 } });
      fixture.detectChanges();

      expect(component.invitations().map((i: InvitationListItem) => i.email)).toEqual(['bob@acme.test']);
      expect(fixture.nativeElement.textContent).not.toContain('stale@acme.test');
    });

    it('ignores a row mutation response that arrives after switching', () => {
      const { component } = create();
      const response = new Subject<unknown>();
      service.resendInvitation.mockReturnValue(response);

      component.resend(pending);
      expect(component.isBusy(pending.id)).toBe(true);

      workspaces.select('org-2');
      const listCalls = service.listInvitations.mock.calls.length;
      response.next({ success: true, data: pending });

      expect(toast.success).not.toHaveBeenCalled();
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
      workspaces.select('org-2');
      component.onEmailsInput('new@beta.test');

      response.next({ success: true, data: { total: 1, invited: 1, skipped: 0, results: [] } });
      response.error({ error: { code: 'INVITATION_VALIDATION_FAILED', data: { errors: [{ email: 'old@acme.test', code: 'ALREADY_INVITED' }] } } });

      expect(component.emailsInput()).toBe('new@beta.test');
      expect(component.submitSuccess()).toBeNull();
      expect(component.recipientErrors()).toEqual([]);
      expect(component.submitting()).toBe(false);
      expect(toast.success).not.toHaveBeenCalled();
    });

    it('does not revoke when the confirmation resolves after a switch', () => {
      const { component } = create();
      const answer = new Subject<boolean>();
      confirmService.confirm.mockReturnValue(answer);

      component.confirmRevoke(pending);
      workspaces.select('org-2');
      answer.next(true);

      expect(service.revokeInvitation).not.toHaveBeenCalled();
    });

    it('hides the previous workspace rows at once and shows a skeleton until the new list arrives', () => {
      const { fixture } = create();
      const beta = new Subject<unknown>();
      service.listInvitations.mockReturnValue(beta);

      workspaces.select('org-2');
      fixture.detectChanges();

      expect(fixture.nativeElement.textContent).not.toContain('bob@acme.test');
      expect(fixture.nativeElement.querySelector('[data-testid="invitations-skeleton"]')).not.toBeNull();

      beta.next({ success: true, data: { items: [{ ...pending, email: 'new@beta.test' }], total: 1, limit: 20, offset: 0 } });
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('[data-testid="invitations-skeleton"]')).toBeNull();
      expect(fixture.nativeElement.textContent).toContain('new@beta.test');
    });

    it('does not leave a loader behind after rapid A -> B -> A switching', () => {
      const { fixture, component } = create();
      service.listInvitations.mockReturnValueOnce(new Subject()).mockReturnValue(
        of({ success: true, data: { items: [pending], total: 1, limit: 20, offset: 0 } }),
      );

      workspaces.select('org-2');
      workspaces.select('org-1');
      fixture.detectChanges();

      expect(component.listLoading()).toBe(false);
      expect(fixture.nativeElement.querySelector('[data-testid="invitations-skeleton"]')).toBeNull();
      expect(fixture.nativeElement.textContent).toContain('bob@acme.test');
    });
  });

  describe('pending states', () => {
    it('shows the spinner inside the clicked row button and disables the row', () => {
      const { fixture, component } = create();
      service.resendInvitation.mockReturnValue(new Subject());

      component.resend(pending);
      fixture.detectChanges();

      const buttons = Array.from(fixture.nativeElement.querySelectorAll('.cell-actions button')) as HTMLButtonElement[];
      expect(buttons[0].textContent).toContain('Resending');
      expect(buttons[0].getAttribute('aria-busy')).toBe('true');
      expect(buttons.every((button) => button.disabled)).toBe(true);
      expect(buttons[1].textContent).toContain('Revoke');
    });

    it('releases the row after a failure', () => {
      const { fixture, component } = create();
      service.revokeInvitation.mockReturnValue(throwError(() => ({ status: 500, error: {} })));

      component.revoke(pending);
      fixture.detectChanges();

      const buttons = Array.from(fixture.nativeElement.querySelectorAll('.cell-actions button')) as HTMLButtonElement[];
      expect(buttons.some((button) => button.disabled)).toBe(false);
      expect(buttons[1].textContent).not.toContain('Revoking');
    });

    it('dims the current rows while the same workspace refreshes', () => {
      const { fixture, component } = create();
      service.listInvitations.mockReturnValue(new Subject());

      component.setStatusFilter('PENDING');
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('.table-wrapper.is-refreshing')).not.toBeNull();
    });

    it('offers a retry when the workspace list could not be loaded', () => {
      organizationService.listOrganizations.mockReturnValue(
        throwError(() => ({ status: 503, error: { message: 'Service unavailable' } })),
      );
      const { fixture } = create();

      const alert = fixture.nativeElement.querySelector('[data-testid="workspace-error"]');
      expect(alert.textContent).toContain('Service unavailable');

      organizationService.listOrganizations.mockReturnValue(
        of({ success: true, data: [{ id: 'org-1', name: 'Acme', slug: 'acme', status: 'ACTIVE' }] }),
      );
      alert.querySelector('button').click();
      fixture.detectChanges();

      expect(fixture.nativeElement.textContent).toContain('bob@acme.test');
    });
  });
});
