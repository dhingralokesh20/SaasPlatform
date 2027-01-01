import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { BehaviorSubject, of, Subject } from 'rxjs';

import { DashboardLayoutComponent } from './dashboard-layout.component';
import { OrganizationService } from '../../service/organization.service';
import { AuthState } from '../../state/auth.state';
import { WorkspaceState } from '../../state/workspace.state';
import { ToastService } from '../../shared/toast/toast.service';
import { Organization } from '../../interfaces/invitation.interface';

@Component({ template: 'page' })
class PageStub {}

const org = (id: string, name: string): Organization => ({ id, name, slug: id, status: 'ACTIVE' });

describe('DashboardLayoutComponent', () => {
  const organizationService = { listOrganizations: vi.fn() };
  const authState = {
    user$: new BehaviorSubject({ id: 'u1', email: 'me@acme.test', firstName: 'Mia' }),
    logout: vi.fn(),
    signingOut: signal(false),
  };

  const setup = async (url: string) => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'onboarding', component: PageStub },
          {
            path: '',
            component: DashboardLayoutComponent,
            children: [
              { path: 'dashboard', component: PageStub, data: { title: 'Overview' } },
              { path: 'members', component: PageStub, data: { title: 'Members' } },
            ],
          },
        ]),
        { provide: OrganizationService, useValue: organizationService },
        { provide: AuthState, useValue: authState },
      ],
    });
    const toast = TestBed.inject(ToastService);
    vi.spyOn(toast, 'success');
    vi.spyOn(toast, 'error');
    const harness = await RouterTestingHarness.create(url);
    await harness.fixture.whenStable();
    return {
      harness,
      toast,
      router: TestBed.inject(Router),
      workspaces: TestBed.inject(WorkspaceState),
      el: harness.routeNativeElement?.ownerDocument ?? document,
    };
  };

  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    organizationService.listOrganizations.mockReturnValue(
      of({ success: true, data: [org('org-1', 'Acme'), org('org-2', 'Beta')] }),
    );
  });

  it('loads workspaces and shows the current one in the switcher and breadcrumb', async () => {
    const { harness, workspaces } = await setup('/dashboard');
    const root: HTMLElement = harness.fixture.nativeElement;

    expect(workspaces.currentId()).toBe('org-1');
    expect(root.querySelector('[data-testid="workspace-switcher"]')!.textContent).toContain('Acme');
    expect(root.querySelector('.topbar-crumbs')!.textContent).toContain('Acme');
    expect(root.querySelector('.topbar-crumbs')!.textContent).toContain('Overview');
  });

  it('keeps the sidebar and header and shows a content skeleton until the first workspace loads', async () => {
    const list = new Subject<unknown>();
    organizationService.listOrganizations.mockReturnValue(list);
    const { harness } = await setup('/dashboard');
    const root: HTMLElement = harness.fixture.nativeElement;

    expect(root.querySelector('[data-testid="page-skeleton"]')).not.toBeNull();
    expect(root.querySelector('.sidebar-nav')).not.toBeNull();
    expect(root.querySelector('.topbar')).not.toBeNull();
    expect(root.textContent).not.toContain('page');

    list.next({ success: true, data: [org('org-1', 'Acme')] });
    harness.fixture.detectChanges();
    await harness.fixture.whenStable();

    expect(root.querySelector('[data-testid="page-skeleton"]')).toBeNull();
    expect(root.textContent).toContain('page');
  });

  it('hides unfinished pages from navigation', async () => {
    const { harness } = await setup('/dashboard');
    const links = Array.from(
      (harness.fixture.nativeElement as HTMLElement).querySelectorAll('.sidebar-nav a'),
    ).map((a) => a.textContent?.trim());

    expect(links).toEqual(['Overview', 'Members', 'Invitations']);
  });

  it('selects the workspace from ?organizationId, toasts a join and cleans the URL', async () => {
    const { router, workspaces, toast } = await setup('/members?organizationId=org-2&joined=Beta');

    expect(workspaces.currentId()).toBe('org-2');
    expect(toast.success).toHaveBeenCalledWith('You joined Beta.');
    expect(router.url).toBe('/members');
  });

  it('names the joined workspace from the backend, never from the URL', async () => {
    const { toast } = await setup('/dashboard?organizationId=org-2&joined=Evil%20Corp');

    expect(toast.success).toHaveBeenCalledWith('You joined Beta.');
    expect(toast.success).not.toHaveBeenCalledWith(expect.stringContaining('Evil'));
  });

  it('confirms nothing for a join link without an accessible workspace', async () => {
    const { toast } = await setup('/dashboard?joined=Evil%20Corp');

    expect(toast.success).not.toHaveBeenCalled();
  });

  it('reloads the list for an unknown id and reports an inaccessible one', async () => {
    const { harness, workspaces, toast } = await setup('/dashboard');
    expect(organizationService.listOrganizations).toHaveBeenCalledTimes(1);

    await harness.navigateByUrl('/dashboard?organizationId=someone-elses-org');
    await harness.fixture.whenStable();

    expect(organizationService.listOrganizations).toHaveBeenCalledTimes(2);
    expect(workspaces.currentId()).toBe('org-1');
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("isn't available"));
  });

  it('switches workspace from the switcher menu, which lists only accessible workspaces', async () => {
    const { harness, workspaces } = await setup('/dashboard');
    const root: HTMLElement = harness.fixture.nativeElement;

    (root.querySelector('[data-testid="workspace-switcher"]') as HTMLButtonElement).click();
    harness.fixture.detectChanges();

    const items = Array.from(document.querySelectorAll('.switcher-menu [role="menuitemradio"]'));
    expect(items.map((item) => item.textContent?.replace(/\s+/g, ' ').trim())).toEqual(['A Acme', 'B Beta']);
    expect(items[0].getAttribute('aria-checked')).toBe('true');

    (items[1] as HTMLButtonElement).click();
    harness.fixture.detectChanges();

    expect(workspaces.currentId()).toBe('org-2');
    expect(root.querySelector('[data-testid="workspace-switcher"]')!.textContent).toContain('Beta');
  });

  it('signs out from the account menu', async () => {
    const { harness } = await setup('/dashboard');
    const root: HTMLElement = harness.fixture.nativeElement;

    (root.querySelector('[data-testid="account-menu"]') as HTMLButtonElement).click();
    harness.fixture.detectChanges();
    (document.querySelector('[data-testid="logout"]') as HTMLButtonElement).click();

    expect(authState.logout).toHaveBeenCalled();
  });

  it('sends users without a workspace to onboarding', async () => {
    organizationService.listOrganizations.mockReturnValue(of({ success: true, data: [] }));

    const { router, harness } = await setup('/dashboard');
    await harness.fixture.whenStable();

    expect(router.url).toBe('/onboarding');
  });
});
