import { Injectable } from '@angular/core';
import { BehaviorSubject, Subscription } from 'rxjs';
import { Router } from '@angular/router';

import { InvitationService } from '../service/invitation.service';
import { AuthService } from '../service/auth.service';
import { AuthState } from './auth.state';
import { InvitationContext } from '../interfaces/invitation.interface';

const DEFAULT_ERROR_MESSAGE = 'This invitation is invalid or has expired.';
const CHECK_USER_ERROR_MESSAGE = 'Something went wrong. Please try again.';
const ACCEPT_ERROR_MESSAGE = 'We could not accept this invitation. Please try again.';

export interface InvitationError {
  code: string | null;
  message: string;
}

// Codes after which retrying the same request can succeed.
const RETRYABLE_ACCEPT_CODES = new Set(['USER_PROJECTION_UNAVAILABLE', 'RATE_LIMIT_EXCEEDED']);

const toError = (err: any, fallback: string): InvitationError => ({
  code: err?.error?.code ?? null,
  message: err?.error?.message || fallback,
});

@Injectable({
  providedIn: 'root',
})
export class InvitationState {
  private readonly loadingSubject = new BehaviorSubject<boolean>(false);
  private readonly errorSubject = new BehaviorSubject<InvitationError | null>(null);
  private readonly contextSubject = new BehaviorSubject<InvitationContext | null>(null);

  private readonly checkingUserSubject = new BehaviorSubject<boolean>(false);
  private readonly checkUserErrorSubject = new BehaviorSubject<string | null>(null);

  private readonly acceptingSubject = new BehaviorSubject<boolean>(false);
  private readonly acceptErrorSubject = new BehaviorSubject<
    (InvitationError & { retryable: boolean }) | null
  >(null);

  readonly loading$ = this.loadingSubject.asObservable();
  readonly error$ = this.errorSubject.asObservable();
  readonly context$ = this.contextSubject.asObservable();

  readonly checkingUser$ = this.checkingUserSubject.asObservable();
  readonly checkUserError$ = this.checkUserErrorSubject.asObservable();

  readonly accepting$ = this.acceptingSubject.asObservable();
  readonly acceptError$ = this.acceptErrorSubject.asObservable();

  private token: string | null = null;

  // In-flight requests of the current token; cancelled when the token
  // changes so a slow response for an old link cannot overwrite the new one.
  private requests = new Subscription();

  constructor(
    private readonly invitationService: InvitationService,
    private readonly authService: AuthService,
    private readonly authState: AuthState,
    private readonly router: Router,
  ) {}

  /** URL of the acceptance page for the current token. */
  private returnTo(): string {
    return `/accept-invitation?token=${encodeURIComponent(this.token ?? '')}`;
  }

  /**
   * Fetches the invitation acceptance context for the given raw token.
   * Only validates/renders context - never mutates the invitation.
   */
  validateInvitation(token: string): void {
    this.reset();
    this.token = token;

    this.loadingSubject.next(true);

    this.requests.add(
      this.invitationService.getInvitationContext(token).subscribe({
        next: (res) => {
          this.contextSubject.next(res.data);
          this.loadingSubject.next(false);
        },
        error: (err) => {
          this.errorSubject.next(toError(err, DEFAULT_ERROR_MESSAGE));
          this.loadingSubject.next(false);
        },
      }),
    );
  }

  /**
   * Handles the unauthenticated "Continue" action: checks whether the
   * invited email already has an account, then routes to the existing
   * login/register page, preserving the invitation token via `returnTo`
   * so the user can be brought back to this invitation after auth.
   */
  continueToAuth(): void {
    const context = this.contextSubject.value;

    if (!context || !this.token || this.checkingUserSubject.value) {
      return;
    }

    this.checkingUserSubject.next(true);
    this.checkUserErrorSubject.next(null);

    this.requests.add(
      this.authService.checkUserExists(context.email).subscribe({
        next: (res) => {
          this.checkingUserSubject.next(false);

          const destination = res.data.exists ? '/login' : '/register';

          this.router.navigate([destination], {
            queryParams: { returnTo: this.returnTo(), email: context.email },
          });
        },
        error: (err) => {
          this.checkingUserSubject.next(false);
          this.checkUserErrorSubject.next(err?.error?.message || CHECK_USER_ERROR_MESSAGE);
        },
      }),
    );
  }

  /**
   * Explicit acceptance. The backend re-validates everything; the frontend
   * only prevents duplicate submissions. Failures are never retried
   * automatically - the user retries with the button.
   */
  acceptInvitation(): void {
    const context = this.contextSubject.value;

    if (!context || !this.token || this.acceptingSubject.value) {
      return;
    }

    this.acceptingSubject.next(true);
    this.acceptErrorSubject.next(null);

    this.requests.add(
      this.invitationService.acceptInvitation(this.token).subscribe({
        next: (res) => {
          this.acceptingSubject.next(false);

          this.router.navigate(['/dashboard'], {
            replaceUrl: true,
            queryParams: {
              organizationId: res.data.organizationId,
              joined: context.organization.name,
            },
          });
        },
        error: (err) => {
          this.acceptingSubject.next(false);

          const error = toError(err, ACCEPT_ERROR_MESSAGE);

          this.acceptErrorSubject.next({
            ...error,
            retryable: RETRYABLE_ACCEPT_CODES.has(error.code ?? ''),
          });
        },
      }),
    );
  }

  /**
   * Signed in with an account other than the invited one: sign out and go
   * to login for the invited email, coming back here afterwards.
   */
  switchAccount(): void {
    const context = this.contextSubject.value;

    if (!context || !this.token) {
      return;
    }

    const loginUrl = this.router.serializeUrl(
      this.router.createUrlTree(['/login'], {
        queryParams: { returnTo: this.returnTo(), email: context.email },
      }),
    );

    this.authState.logout(loginUrl);
  }

  reset(): void {
    this.requests.unsubscribe();
    this.requests = new Subscription();

    this.token = null;
    this.loadingSubject.next(false);
    this.errorSubject.next(null);
    this.contextSubject.next(null);
    this.checkingUserSubject.next(false);
    this.checkUserErrorSubject.next(null);
    this.acceptingSubject.next(false);
    this.acceptErrorSubject.next(null);
  }
}
