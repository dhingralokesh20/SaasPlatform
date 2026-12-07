import { Injectable } from '@angular/core';
import { BehaviorSubject } from 'rxjs';
import { Router } from '@angular/router';

import { InvitationService } from '../service/invitation.service';
import { AuthService } from '../service/auth.service';
import { InvitationContext } from '../interfaces/invitation.interface';

const DEFAULT_ERROR_MESSAGE = 'This invitation is invalid or has expired.';
const CHECK_USER_ERROR_MESSAGE = 'Something went wrong. Please try again.';

@Injectable({
  providedIn: 'root',
})
export class InvitationState {
  private readonly loadingSubject = new BehaviorSubject<boolean>(false);
  private readonly errorSubject = new BehaviorSubject<string | null>(null);
  private readonly contextSubject = new BehaviorSubject<InvitationContext | null>(null);

  private readonly checkingUserSubject = new BehaviorSubject<boolean>(false);
  private readonly checkUserErrorSubject = new BehaviorSubject<string | null>(null);

  readonly loading$ = this.loadingSubject.asObservable();
  readonly error$ = this.errorSubject.asObservable();
  readonly context$ = this.contextSubject.asObservable();

  readonly checkingUser$ = this.checkingUserSubject.asObservable();
  readonly checkUserError$ = this.checkUserErrorSubject.asObservable();

  private token: string | null = null;

  constructor(
    private readonly invitationService: InvitationService,
    private readonly authService: AuthService,
    private readonly router: Router,
  ) {}

  /**
   * Fetches the invitation acceptance context for the given raw token.
   * Only validates/renders context - never mutates the invitation.
   */
  validateInvitation(token: string): void {
    this.token = token;

    this.loadingSubject.next(true);
    this.errorSubject.next(null);
    this.contextSubject.next(null);

    this.invitationService.getInvitationContext(token).subscribe({
      next: (res) => {
        this.contextSubject.next(res.data);
        this.loadingSubject.next(false);
      },
      error: (err) => {
        this.errorSubject.next(err?.error?.message || DEFAULT_ERROR_MESSAGE);
        this.loadingSubject.next(false);
      },
    });
  }

  /**
   * Handles the unauthenticated "Continue" action: checks whether the
   * invited email already has an account, then routes to the existing
   * login/register page, preserving the invitation token via `returnTo`
   * so the user can be brought back to this invitation after auth.
   */
  continueToAuth(): void {
    const context = this.contextSubject.value;
    const token = this.token;

    if (!context || !token) {
      return;
    }

    this.checkingUserSubject.next(true);
    this.checkUserErrorSubject.next(null);

    this.authService.checkUserExists(context.email).subscribe({
      next: (res) => {
        this.checkingUserSubject.next(false);

        const returnTo = `/accept-invitation?token=${token}`;
        const destination = res.data.exists ? '/login' : '/register';

        this.router.navigate([destination], {
          queryParams: { returnTo, email: context.email },
        });
      },
      error: (err) => {
        this.checkingUserSubject.next(false);
        this.checkUserErrorSubject.next(
          err?.error?.message || CHECK_USER_ERROR_MESSAGE,
        );
      },
    });
  }

  reset(): void {
    this.token = null;
    this.loadingSubject.next(false);
    this.errorSubject.next(null);
    this.contextSubject.next(null);
    this.checkingUserSubject.next(false);
    this.checkUserErrorSubject.next(null);
  }
}
