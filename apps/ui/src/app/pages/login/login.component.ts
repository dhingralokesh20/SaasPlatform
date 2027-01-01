import { Component, inject, ViewChild, ChangeDetectorRef, OnInit } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { CommonModule } from '@angular/common';

import { AuthService } from '../../service/auth.service';
import { AuthState } from '../../state/auth.state';
import { OtpVerificationComponent } from './otp-verification/otp-verification.component';
import { isInvitationReturnTo, safeReturnTo } from '../../utils/return-to';
import { AuthLayoutComponent } from '../../shared/ui/auth-layout.component';
import { SpinnerComponent } from '../../shared/ui/spinner.component';
import { IconComponent } from '../../shared/ui/icon.component';

@Component({
  selector: 'app-login',
  imports: [
    ReactiveFormsModule,
    RouterLink,
    CommonModule,
    OtpVerificationComponent,
    AuthLayoutComponent,
    SpinnerComponent,
    IconComponent,
  ],
  standalone: true,
  templateUrl: './login.component.html',
})
export class LoginComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  private readonly authState = inject(AuthState);
  private readonly cdr = inject(ChangeDetectorRef);

  @ViewChild(OtpVerificationComponent)
  otpComponent!: OtpVerificationComponent;

  /** True from submit until navigation (or failure), including the profile fetch. */
  protected loading = false;
  protected verifyingOtp = false;
  protected resendingOtp = false;

  protected errorMessage: string | null = null;
  protected hidePassword = true;

  protected showOtpChallenge = false;

  protected otpSuccess = false;
  protected otpSuccessMessage = 'Verification successful. Continuing...';

  protected otpErrorType: 'none' | 'invalid' | 'expired' | 'blocked' = 'none';

  protected otpAttempts = 0;

  private challengeId: string | null = null;

  /**
   * Where to go after authentication. Read once on init and kept in memory,
   * so it survives the MFA step (same component); validated as an in-app
   * path before use.
   */
  private returnTo: string | null = null;

  protected fromInvitation = false;

  /**
   * Registration requires an invited email (the register page is unusable
   * without one), so the "Create one" link exists only for invitation flows.
   */
  protected registerQueryParams: { returnTo: string; email: string } | null = null;

  protected readonly form = this.fb.nonNullable.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', Validators.required],
    rememberMe: [false],
  });

  ngOnInit(): void {
    const params = this.route.snapshot.queryParamMap;

    this.returnTo = safeReturnTo(params.get('returnTo'));
    this.fromInvitation = isInvitationReturnTo(this.returnTo);

    const email = params.get('email');

    if (email) {
      this.form.controls.email.setValue(email);
    }

    if (this.fromInvitation && this.returnTo && email) {
      this.registerQueryParams = { returnTo: this.returnTo, email };
    }
  }

  protected togglePasswordVisibility(): void {
    this.hidePassword = !this.hidePassword;
  }

  protected onSubmit(): void {
    if (this.form.invalid || this.loading) {
      this.form.markAllAsTouched();
      return;
    }

    const { email, password, rememberMe } = this.form.getRawValue();

    this.loading = true;
    this.errorMessage = null;

    this.authService
      .login({
        email,
        password,
        rememberMe,
      })
      .subscribe({
        next: (res: any) => {

          if (res.data.requiresMfa) {
            this.loading = false;
            this.showOtpChallenge = true;

            // IMPORTANT FIX
            this.challengeId = res.data.challengeId;

            this.otpErrorType = 'none';
            this.otpSuccess = false;
            this.otpAttempts = 0;

            this.cdr.detectChanges();

            return;
          }

          // Stays loading through the profile fetch so the button cannot be
          // pressed again before navigation.
          this.completeLogin();
        },

        error: (err) => {

          this.loading = false;

          this.errorMessage = err?.error?.message || 'Login failed. Please try again.';

          this.cdr.detectChanges();
        },
      });
  }

  protected onVerifyOtp(code: string): void {
    // A paste auto-submits; ignore repeats while verifying or after success.
    if (this.verifyingOtp || this.otpSuccess) {
      return;
    }

    if (!this.challengeId) {
      this.errorMessage = 'Invalid MFA session.';

      return;
    }

    this.verifyingOtp = true;

    this.otpErrorType = 'none';

    this.authService
      .verifyMFA({
        challengeId: this.challengeId,
        otp: code,
      })
      .subscribe({
        next: (res) => {

          this.verifyingOtp = false;

          this.otpSuccess = true;

          this.otpSuccessMessage = 'Verification successful. Continuing...';

          this.cdr.detectChanges();

          // The success message stays visible until navigation; no added delay.
          this.completeLogin();
        },

        error: (err) => {

          this.verifyingOtp = false;

          const errorCode = err?.error?.code;

          switch (errorCode) {
            case 'OTP_EXPIRED':
              this.otpErrorType = 'expired';

              break;

            case 'OTP_LOCKED':
              this.otpErrorType = 'blocked';

              break;

            case 'INVALID_OTP':
              this.otpErrorType = 'invalid';

              break;

            default:
              this.otpErrorType = 'invalid';
          }

          this.cdr.detectChanges();
        },
      });
  }

  protected onResendOtp(): void {
    if (!this.challengeId || this.resendingOtp) {
      return;
    }

    this.resendingOtp = true;
    this.errorMessage = null;

    this.authService
      .resendMFAOtp({
        challengeId: this.challengeId,
      })
      .subscribe({
        next: () => {
          this.resendingOtp = false;
          this.otpComponent?.restartResendCooldown();

          this.otpErrorType = 'none';

          this.cdr.detectChanges();
        },

        error: (err) => {
          this.resendingOtp = false;

          this.errorMessage = err?.error?.message || 'Failed to resend OTP.';

          this.cdr.detectChanges();
        },
      });
  }

  protected onBackToLogin(): void {
    this.showOtpChallenge = false;

    this.challengeId = null;

    this.otpErrorType = 'none';

    this.otpSuccess = false;

    this.errorMessage = null;
  }

  private completeLogin(): void {
    this.authService.me().subscribe({
      next: (user) => {
        if (!user) {
          this.failLogin();
          return;
        }

        this.authState.setUser(user);

        this.router.navigateByUrl(this.returnTo ?? '/dashboard');
      },

      error: () => this.failLogin(),
    });
  }

  /** Profile could not be loaded: release every pending state. */
  private failLogin(): void {
    this.loading = false;
    this.verifyingOtp = false;
    this.otpSuccess = false;
    this.errorMessage = 'Failed to fetch user profile.';

    this.showOtpChallenge = false;

    this.cdr.detectChanges();
  }
}
