import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';

import { OnboardingComponent, slugify } from './onboarding.component';
import { OrganizationService } from '../../service/organization.service';
import { AuthState } from '../../state/auth.state';
import { WorkspaceState } from '../../state/workspace.state';

describe('slugify', () => {
  it('derives a backend-valid slug from a name', () => {
    expect(slugify('  Acme Inc. ')).toBe('acme-inc');
    expect(slugify('Café  — Ops!!')).toBe('cafe-ops');
    expect(slugify('---')).toBe('');
  });
});

describe('OnboardingComponent', () => {
  const organizationService = { listOrganizations: vi.fn(), createOrganization: vi.fn() };
  let router: Router;

  const created = {
    success: true,
    data: {
      organization: { id: 'org-9', name: 'Acme Inc.', slug: 'acme-inc', status: 'ACTIVE' },
      membership: { id: 'm9', organizationId: 'org-9', status: 'ACTIVE' },
    },
  };

  const create = () => {
    TestBed.configureTestingModule({
      imports: [OnboardingComponent],
      providers: [
        provideRouter([]),
        { provide: OrganizationService, useValue: organizationService },
        {
          provide: AuthState,
          useValue: { user$: new BehaviorSubject({ id: 'u1', email: 'me@acme.test' }), logout: vi.fn() },
        },
      ],
    });
    router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockResolvedValue(true);
    const fixture = TestBed.createComponent(OnboardingComponent);
    fixture.detectChanges();
    return { fixture, component: fixture.componentInstance as any };
  };

  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    organizationService.listOrganizations.mockReturnValue(of({ success: true, data: [] }));
  });

  it('fills the identifier from the name until it is edited', () => {
    const { component } = create();

    component.form.controls.name.setValue('Acme Inc.');
    expect(component.form.controls.slug.value).toBe('acme-inc');

    component.onSlugInput();
    component.form.controls.slug.setValue('acme');
    component.form.controls.name.setValue('Acme Corporation');
    expect(component.form.controls.slug.value).toBe('acme');
  });

  it('does not submit an invalid form', () => {
    const { component } = create();
    component.form.controls.name.setValue('Acme');
    component.form.controls.slug.setValue('Not Valid');

    component.onSubmit();

    expect(organizationService.createOrganization).not.toHaveBeenCalled();
    expect(component.form.controls.slug.touched).toBe(true);
  });

  it('creates the workspace, refreshes the workspace list and opens it', async () => {
    organizationService.createOrganization.mockReturnValue(of(created));
    const { component } = create();
    organizationService.listOrganizations.mockReturnValue(
      of({ success: true, data: [created.data.organization] }),
    );
    component.form.controls.name.setValue('  Acme Inc. ');

    component.onSubmit();
    await Promise.resolve();

    const [input, key] = organizationService.createOrganization.mock.calls[0];
    expect(input).toEqual({ name: 'Acme Inc.', slug: 'acme-inc' });
    expect(key).toMatch(/^[0-9a-f-]{36}$/);
    expect(TestBed.inject(WorkspaceState).currentId()).toBe('org-9');
    expect(router.navigate).toHaveBeenCalledWith(['/dashboard'], {
      replaceUrl: true,
      queryParams: { organizationId: 'org-9' },
    });
  });

  it('ignores a second submit while one is in flight', () => {
    organizationService.createOrganization.mockReturnValue(new Subject());
    const { component } = create();
    component.form.controls.name.setValue('Acme');

    component.onSubmit();
    component.onSubmit();

    expect(organizationService.createOrganization).toHaveBeenCalledTimes(1);
  });

  it('reuses the idempotency key for an identical retry and rotates it after an edit', () => {
    organizationService.createOrganization.mockReturnValue(
      throwError(() => ({ status: 0, error: null })),
    );
    const { component } = create();
    component.form.controls.name.setValue('Acme');

    component.onSubmit();
    component.onSubmit();
    component.form.controls.name.setValue('Acme 2');
    component.onSubmit();

    const keys = organizationService.createOrganization.mock.calls.map((call) => call[1]);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it('marks a taken identifier on the field', () => {
    organizationService.createOrganization.mockReturnValue(
      throwError(() => ({ status: 409, error: { code: 'ORGANIZATION_SLUG_EXISTS', message: 'exists' } })),
    );
    const { fixture, component } = create();
    component.form.controls.name.setValue('Acme');

    component.onSubmit();
    fixture.detectChanges();

    expect(component.form.controls.slug.hasError('taken')).toBe(true);
    expect(fixture.nativeElement.querySelector('[data-testid="slug-taken"]')).not.toBeNull();
    expect(component.submitting()).toBe(false);
  });

  it('maps backend field validation errors and shows other failures', () => {
    organizationService.createOrganization.mockReturnValueOnce(
      throwError(() => ({
        status: 400,
        error: { code: 'VALIDATION_ERROR', data: { name: ['Organization name is required'] } },
      })),
    );
    const { fixture, component } = create();
    component.form.controls.name.setValue('Acme');

    component.onSubmit();
    expect(component.form.controls.name.errors).toEqual({ server: 'Organization name is required' });

    organizationService.createOrganization.mockReturnValueOnce(
      throwError(() => ({ status: 500, error: { message: 'Something broke' } })),
    );
    component.form.controls.name.setValue('Acme');
    component.onSubmit();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[data-testid="onboarding-error"]').textContent).toContain(
      'Something broke',
    );
  });
});
