import { Component, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';

import { OrganizationService } from '../../service/organization.service';
import { AuthState } from '../../state/auth.state';
import { WorkspaceState } from '../../state/workspace.state';
import { ToastService } from '../../shared/toast/toast.service';
import { AuthLayoutComponent } from '../../shared/ui/auth-layout.component';
import { SpinnerComponent } from '../../shared/ui/spinner.component';
import { IconComponent } from '../../shared/ui/icon.component';
import { uuid } from '../../utils/uuid';

// Mirrors the backend createOrganizationSchema.
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const NAME_MAX = 150;
const SLUG_MAX = 150;

/** "Acme Inc." -> "acme-inc" */
export function slugify(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SLUG_MAX)
    .replace(/-+$/, '');
}

@Component({
  selector: 'app-onboarding',
  imports: [ReactiveFormsModule, RouterLink, AuthLayoutComponent, SpinnerComponent, IconComponent],
  templateUrl: './onboarding.component.html',
})
export class OnboardingComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly organizationService = inject(OrganizationService);
  private readonly authState = inject(AuthState);
  private readonly toast = inject(ToastService);
  protected readonly workspaceState = inject(WorkspaceState);

  protected readonly submitting = signal(false);
  protected readonly errorMessage = signal<string | null>(null);

  protected readonly form = this.fb.nonNullable.group({
    name: ['', [Validators.required, Validators.maxLength(NAME_MAX), Validators.pattern(/\S/)]],
    slug: [
      '',
      [Validators.required, Validators.maxLength(SLUG_MAX), Validators.pattern(SLUG_PATTERN)],
    ],
  });

  /** The slug follows the name until the user edits it. */
  private slugEdited = false;

  // One key per distinct payload: an identical retry (double click, network
  // failure) reuses it, any edit gets a fresh one.
  private idempotency: { key: string; payload: string } | null = null;

  ngOnInit(): void {
    if (this.workspaceState.status() === 'idle') {
      this.workspaceState.load();
    }

    this.form.controls.name.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((name) => {
        if (!this.slugEdited) {
          this.form.controls.slug.setValue(slugify(name));
        }
      });
  }

  protected onSlugInput(): void {
    this.slugEdited = true;
  }

  protected hasError(control: 'name' | 'slug', error: string): boolean {
    const ctrl = this.form.controls[control];
    return ctrl.touched && ctrl.hasError(error);
  }

  protected onSubmit(): void {
    if (this.submitting()) return;

    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    const input = {
      name: this.form.controls.name.value.trim(),
      slug: this.form.controls.slug.value.trim(),
    };

    const payload = JSON.stringify(input);
    if (this.idempotency?.payload !== payload) {
      this.idempotency = { key: uuid(), payload };
    }

    this.submitting.set(true);
    this.errorMessage.set(null);
    this.form.disable({ emitEvent: false });

    this.organizationService.createOrganization(input, this.idempotency.key).subscribe({
      next: (res) => {
        this.idempotency = null;
        const organization = res.data.organization;

        this.toast.success(`${organization.name} is ready.`);

        // Refresh the accessible list first so the shell opens on the new
        // workspace; the parameter lets the shell retry if this load failed.
        this.workspaceState.load(organization.id).then(() =>
          this.router.navigate(['/dashboard'], {
            replaceUrl: true,
            queryParams: { organizationId: organization.id },
          }),
        );
      },
      error: (err) => {
        this.submitting.set(false);
        // Re-enable first: enable() recomputes validity and would drop the
        // server errors set below.
        this.form.enable({ emitEvent: false });
        this.handleError(err);
      },
    });
  }

  protected onLogout(): void {
    this.authState.logout();
  }

  private handleError(err: any): void {
    const code = err?.error?.code;

    switch (code) {
      case 'ORGANIZATION_SLUG_EXISTS':
        this.form.controls.slug.setErrors({ taken: true });
        this.form.controls.slug.markAsTouched();
        return;

      case 'VALIDATION_ERROR': {
        // { field: [messages] } from the backend validator.
        const fields = (err.error.data ?? {}) as Record<string, string[]>;
        let mapped = false;

        for (const field of ['name', 'slug'] as const) {
          if (fields[field]?.length) {
            this.form.controls[field].setErrors({ server: fields[field].join(' ') });
            this.form.controls[field].markAsTouched();
            mapped = true;
          }
        }

        if (!mapped) {
          this.errorMessage.set(err?.error?.message || 'Please check the form and try again.');
        }
        return;
      }

      case 'IDEMPOTENCY_REQUEST_IN_PROGRESS':
        this.errorMessage.set(
          'Your workspace is still being created. Wait a moment, then try again.',
        );
        return;

      default:
        this.errorMessage.set(
          err?.error?.message || 'Could not create the workspace. Please try again.',
        );
    }
  }
}
