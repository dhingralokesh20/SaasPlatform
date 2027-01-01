import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';

import { MembersComponent } from './members.component';
import { InvitationService } from '../../service/invitation.service';
import { OrganizationService } from '../../service/organization.service';
import { InvitationListItem } from '../../interfaces/invitation.interface';
import { AuthState } from '../../state/auth.state';
import { WorkspaceState } from '../../state/workspace.state';

const accepted = (email: string, id = email): InvitationListItem => ({
  id,
  organizationId: 'org-1',
  email,
  status: 'ACCEPTED',
  expiresAt: '2027-01-01T00:00:00Z',
  acceptedAt: '2026-12-01T00:00:00Z',
  revokedAt: null,
  lastSentAt: '2026-11-30T00:00:00Z',
  resendCount: 0,
  createdAt: '2026-11-30T00:00:00Z',
  invitedBy: { membershipId: 'm1', email: 'owner@acme.test' },
});

const page = (items: InvitationListItem[], total = items.length) =>
  of({ success: true, data: { items, total, limit: 100, offset: 0 } });

describe('MembersComponent', () => {
  const invitationService = { listInvitations: vi.fn() };
  const organizationService = { listOrganizations: vi.fn() };
  let workspaces: WorkspaceState;

  const create = () => {
    TestBed.configureTestingModule({
      imports: [MembersComponent],
      providers: [
        provideRouter([]),
        { provide: InvitationService, useValue: invitationService },
        { provide: OrganizationService, useValue: organizationService },
        { provide: AuthState, useValue: { user$: new BehaviorSubject({ id: 'u1', email: 'me@acme.test' }) } },
      ],
    });
    workspaces = TestBed.inject(WorkspaceState);
    workspaces.load();
    const fixture = TestBed.createComponent(MembersComponent);
    fixture.detectChanges();
    return fixture;
  };

  const rows = (fixture: { nativeElement: HTMLElement }) =>
    Array.from(fixture.nativeElement.querySelectorAll('[data-testid="members-table"] tbody tr')).map(
      (row) => row.textContent?.replace(/\s+/g, ' ').trim(),
    );

  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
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

  it('lists the signed-in user and people who accepted an invitation, without inventing roles', () => {
    invitationService.listInvitations.mockReturnValue(
      page([accepted('bob@acme.test'), accepted('me@acme.test')]),
    );
    const fixture = create();

    expect(invitationService.listInvitations).toHaveBeenCalledWith('org-1', 'ACCEPTED', { limit: 100, offset: 0 });
    const text = rows(fixture);
    expect(text).toHaveLength(2);
    expect(text[0]).toContain('me@acme.test');
    expect(text[0]).toContain('You');
    expect(text[1]).toContain('bob@acme.test');
    expect(fixture.nativeElement.querySelector('[data-testid="members-scope-note"]')).not.toBeNull();
    // The API exposes no roles, so the table must not claim any.
    expect(fixture.nativeElement.querySelector('thead').textContent).not.toContain('Role');
  });

  it('shows an empty state when nobody else has joined', () => {
    invitationService.listInvitations.mockReturnValue(page([]));
    const fixture = create();

    expect(fixture.nativeElement.querySelector('[data-testid="no-members"]')).not.toBeNull();
  });

  it('drops a stale response when the workspace changes', () => {
    const slow = new Subject<unknown>();
    invitationService.listInvitations.mockReturnValueOnce(slow).mockReturnValue(page([accepted('beta@beta.test')]));
    const fixture = create();

    workspaces.select('org-2');
    slow.next({ success: true, data: { items: [accepted('stale@acme.test')], total: 1, limit: 100, offset: 0 } });
    fixture.detectChanges();

    expect(invitationService.listInvitations).toHaveBeenLastCalledWith('org-2', 'ACCEPTED', { limit: 100, offset: 0 });
    expect(fixture.nativeElement.textContent).toContain('beta@beta.test');
    expect(fixture.nativeElement.textContent).not.toContain('stale@acme.test');
  });

  it('shows an error with a retry', () => {
    invitationService.listInvitations
      .mockReturnValueOnce(throwError(() => ({ status: 500, error: { message: 'Boom' } })))
      .mockReturnValue(page([accepted('bob@acme.test')]));
    const fixture = create();

    expect(fixture.nativeElement.textContent).toContain('Boom');
    (fixture.nativeElement.querySelector('.alert .link-button') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('bob@acme.test');
  });

  it('shows a table skeleton while members load and replaces it with the result', () => {
    const response = new Subject<unknown>();
    invitationService.listInvitations.mockReturnValue(response);
    const fixture = create();

    expect(fixture.nativeElement.querySelector('[data-testid="members-skeleton"]')).not.toBeNull();

    response.next({ success: true, data: { items: [accepted('bob@acme.test')], total: 1, limit: 100, offset: 0 } });
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[data-testid="members-skeleton"]')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('bob@acme.test');
  });
});
