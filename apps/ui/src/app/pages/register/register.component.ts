import { Component, inject, ChangeDetectorRef, OnInit } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { CommonModule } from '@angular/common';

import { AuthService } from '../../service/auth.service';
import { AuthState } from '../../state/auth.state';
import { safeReturnTo } from '../../utils/return-to';
import { AuthLayoutComponent } from '../../shared/ui/auth-layout.component';
import { SpinnerComponent } from '../../shared/ui/spinner.component';
import { IconComponent } from '../../shared/ui/icon.component';

@Component({
  selector: 'app-register',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    RouterLink,
    CommonModule,
    AuthLayoutComponent,
    SpinnerComponent,
    IconComponent,
  ],
  templateUrl: './register.component.html',
})
export class RegisterComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  private readonly authState = inject(AuthState);
  private readonly cdr = inject(ChangeDetectorRef);

  protected loading = false;
  protected errorMessage: string | null = null;
  protected hidePassword = true;

  /**
   * The invited email is carried through the invitation flow's existing
   * `returnTo` navigation (InvitationState.continueToAuth -> /register
   * query params) rather than being entered by the user. It is read-only
   * and sent as-is to the register API.
   */
  protected invitedEmail: string | null = null;
  protected missingEmail = false;

  /** Carries the invitation context to the sign-in page. */
  protected signInQueryParams: Record<string, string> = {};

  /** Set when the email is already registered: offer sign-in instead. */
  protected accountExists = false;

  // Mirrors the backend registerSchema, which trims values before checking
  // lengths: a whitespace-only name must fail here, not with a server 400.
  protected readonly form = this.fb.nonNullable.group({
    password: ['', Validators.required],
    username: ['', [Validators.minLength(3), Validators.maxLength(30), Validators.pattern(/^\S*$/)]],
    firstName: ['', [Validators.required, Validators.maxLength(50), Validators.pattern(/\S/)]],
    lastName: ['', [Validators.required, Validators.maxLength(50), Validators.pattern(/\S/)]],
  });

  ngOnInit(): void {
    const email = this.route.snapshot.queryParamMap.get('email');
    const returnTo = safeReturnTo(this.route.snapshot.queryParamMap.get('returnTo'));

    this.signInQueryParams = {
      ...(returnTo && { returnTo }),
      ...(email && { email }),
    };

    if (!email) {
      this.missingEmail = true;
      return;
    }

    this.invitedEmail = email;
  }

  protected togglePasswordVisibility(): void {
    this.hidePassword = !this.hidePassword;
  }

  protected onSubmit(): void {
    if (this.form.invalid || this.loading || !this.invitedEmail) {
      this.form.markAllAsTouched();
      return;
    }

    const { password, username, firstName, lastName } =
      this.form.getRawValue();

    // Username stays optional and must be omitted (not sent as an empty
    // string) so the backend's optional zod validator doesn't reject it.
    const payload: {
      email: string;
      password: string;
      username?: string;
      firstName: string;
      lastName: string;
    } = {
      email: this.invitedEmail,
      password,
      firstName: firstName.trim(),
      lastName: lastName.trim(),
    };

    if (username?.trim()) {
      payload.username = username.trim();
    }

    this.loading = true;
    this.errorMessage = null;
    this.accountExists = false;

    this.authService.register(payload).subscribe({
      next: (res: any) => {
        this.loading = false;

        this.authState.setUser(res.data);

        this.navigateAfterAuth();
      },

      error: (err) => {
        this.loading = false;

        const code = err?.error?.code;

        if (code === 'USER_ALREADY_EXISTS') {
          // Registered in the meantime (or earlier): continue via sign-in;
          // the footer link keeps returnTo and email.
          this.accountExists = true;
          this.errorMessage = 'An account already exists for this email. Please sign in to continue.';
        } else if (code === 'VALIDATION_ERROR' && err?.error?.data) {
          // { field: [messages] } from the backend validator.
          this.errorMessage = Object.entries(err.error.data as Record<string, string[]>)
            .map(([field, messages]) => `${field}: ${messages.join(', ')}`)
            .join(' · ');
        } else {
          this.errorMessage =
            err?.error?.message || 'Registration failed. Please try again.';
        }

        this.cdr.detectChanges();
      },
    });
  }

  /**
   * Invitation flow support: registration only authenticates the account.
   * If a `returnTo` was carried through (e.g. `/accept-invitation?token=...`),
   * send the user back there instead of the dashboard so the invitation
   * acceptance page remains responsible for the actual acceptance step.
   */
  private navigateAfterAuth(): void {
    const returnTo = safeReturnTo(this.route.snapshot.queryParamMap.get('returnTo'));

    if (returnTo) {
      this.router.navigateByUrl(returnTo);
      return;
    }

    this.router.navigate(['/dashboard']);
  }
}
