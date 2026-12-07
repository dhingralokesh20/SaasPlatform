import { Component, inject, ChangeDetectorRef, OnInit } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { CommonModule } from '@angular/common';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';

import { AuthService } from '../../service/auth.service';
import { AuthState } from '../../state/auth.state';

@Component({
  selector: 'app-register',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    RouterLink,
    CommonModule,
    MatProgressSpinnerModule,
  ],
  templateUrl: './register.component.html',
  styleUrl: './register.component.css',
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

  protected readonly form = this.fb.nonNullable.group({
    password: ['', Validators.required],
    username: ['', [Validators.minLength(3), Validators.maxLength(30)]],
    firstName: ['', [Validators.required, Validators.maxLength(50)]],
    lastName: ['', [Validators.required, Validators.maxLength(50)]],
  });

  ngOnInit(): void {
    const email = this.route.snapshot.queryParamMap.get('email');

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
      firstName,
      lastName,
    };

    if (username?.trim()) {
      payload.username = username.trim();
    }

    this.loading = true;
    this.errorMessage = null;

    this.authService.register(payload).subscribe({
      next: (res: any) => {
        this.loading = false;

        this.authState.setUser(res.data);

        this.navigateAfterAuth();
      },

      error: (err) => {
        this.loading = false;

        this.errorMessage =
          err?.error?.message || 'Registration failed. Please try again.';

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
    const returnTo = this.route.snapshot.queryParamMap.get('returnTo');

    if (returnTo && returnTo.startsWith('/')) {
      this.router.navigateByUrl(returnTo);
      return;
    }

    this.router.navigate(['/dashboard']);
  }
}
