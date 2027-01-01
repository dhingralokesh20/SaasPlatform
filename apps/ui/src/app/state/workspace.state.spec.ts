import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';

import { WorkspaceState } from './workspace.state';
import { AuthState } from './auth.state';
import { OrganizationService } from '../service/organization.service';
import { Organization } from '../interfaces/invitation.interface';
import { User } from '../interfaces/user.interface';

const org = (id: string, name = id): Organization => ({ id, name, slug: id, status: 'ACTIVE' });
const list = (...orgs: Organization[]) => of({ success: true, data: orgs });

describe('WorkspaceState', () => {
  const organizationService = { listOrganizations: vi.fn() };
  let user$: BehaviorSubject<User | null>;
  let state: WorkspaceState;

  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    user$ = new BehaviorSubject<User | null>({ id: 'u1', email: 'a@acme.test' });
    TestBed.configureTestingModule({
      providers: [
        { provide: OrganizationService, useValue: organizationService },
        { provide: AuthState, useValue: { user$ } },
      ],
    });
    state = TestBed.inject(WorkspaceState);
    organizationService.listOrganizations.mockReturnValue(list(org('a', 'Acme'), org('b', 'Beta')));
  });

  it('loads the accessible workspaces and selects the first by default', async () => {
    await expect(state.load()).resolves.toBe('fallback');

    expect(state.status()).toBe('ready');
    expect(state.workspaces().map((w) => w.id)).toEqual(['a', 'b']);
    expect(state.current()?.name).toBe('Acme');
  });

  it('selects a requested workspace only if it is accessible', async () => {
    await expect(state.load('b')).resolves.toBe('selected');
    expect(state.currentId()).toBe('b');

    await expect(state.load('not-mine')).resolves.toBe('unavailable');
    // Keeps the current, valid selection.
    expect(state.currentId()).toBe('b');
  });

  it('refuses to select an id outside the accessible list', async () => {
    await state.load();

    expect(state.select('not-mine')).toBe(false);
    expect(state.currentId()).toBe('a');
  });

  it('emits selection changes once per change', async () => {
    const seen: Array<string | null> = [];
    state.currentId$.subscribe((id) => seen.push(id));
    await state.load();

    state.select('b');
    state.select('b');

    expect(seen).toEqual([null, 'a', 'b']);
  });

  it('ignores a superseded load response', async () => {
    const slow = new Subject<unknown>();
    organizationService.listOrganizations.mockReturnValueOnce(slow);
    const first = state.load();

    organizationService.listOrganizations.mockReturnValueOnce(list(org('c', 'Cobalt')));
    await state.load();
    slow.next({ success: true, data: [org('a')] });

    await expect(first).resolves.toBe('superseded');
    expect(state.workspaces().map((w) => w.id)).toEqual(['c']);
    expect(state.currentId()).toBe('c');
  });

  it('remembers the last workspace per user', async () => {
    await state.load();
    state.select('b');

    state.reset();
    await state.load();

    expect(state.currentId()).toBe('b');
  });

  it('falls back when the remembered workspace is no longer accessible', async () => {
    localStorage.setItem('worksphere.workspace.u1', 'gone');

    await state.load();

    expect(state.currentId()).toBe('a');
  });

  it('keeps the previous list when a refresh fails', async () => {
    await state.load();
    organizationService.listOrganizations.mockReturnValueOnce(
      throwError(() => ({ status: 503, error: { message: 'Service unavailable' } })),
    );

    await expect(state.load()).resolves.toBe('error');

    expect(state.status()).toBe('error');
    expect(state.error()).toBe('Service unavailable');
    expect(state.current()?.id).toBe('a');
  });

  it('reports empty when the user has no workspace', async () => {
    organizationService.listOrganizations.mockReturnValueOnce(list());

    await state.load();

    expect(state.isEmpty()).toBe(true);
    expect(state.currentId()).toBeNull();
  });

  it('clears everything when the user signs out or changes', async () => {
    await state.load();

    user$.next(null);

    expect(state.workspaces()).toEqual([]);
    expect(state.currentId()).toBeNull();
    expect(state.status()).toBe('idle');
  });

  it('detects lost access to the current workspace', async () => {
    await state.load();
    organizationService.listOrganizations.mockReturnValueOnce(list(org('b', 'Beta')));

    await expect(state.handleAccessLost('a')).resolves.toBe(true);
    expect(state.currentId()).toBe('b');

    // A rejection for a workspace that is no longer current changes nothing.
    await expect(state.handleAccessLost('a')).resolves.toBe(false);
  });
});
