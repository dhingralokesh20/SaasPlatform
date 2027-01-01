import { Component, DestroyRef, inject, OnInit } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';

import { InvitationState } from '../../state/invitation.state';
import { AuthLayoutComponent } from '../../shared/ui/auth-layout.component';
import { SpinnerComponent } from '../../shared/ui/spinner.component';
import { IconComponent } from '../../shared/ui/icon.component';

// Outcomes where the user is (or already was) a member: offer the dashboard.
const MEMBER_CODES = new Set(['INVITATION_ALREADY_ACCEPTED', 'ALREADY_MEMBER']);

@Component({
  selector: 'app-accept-invitation',
  standalone: true,
  imports: [CommonModule, RouterLink, AuthLayoutComponent, SpinnerComponent, IconComponent],
  templateUrl: './accept-invitation.component.html',
})
export class AcceptInvitationComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly invitationState = inject(InvitationState);

  protected readonly loading$ = this.invitationState.loading$;
  protected readonly error$ = this.invitationState.error$;
  protected readonly context$ = this.invitationState.context$;

  protected readonly checkingUser$ = this.invitationState.checkingUser$;
  protected readonly checkUserError$ = this.invitationState.checkUserError$;

  protected readonly accepting$ = this.invitationState.accepting$;
  protected readonly acceptError$ = this.invitationState.acceptError$;

  protected missingToken = false;

  ngOnInit(): void {
    // The component is reused when navigating between invitation links, so
    // react to every token change rather than reading the snapshot once.
    this.route.queryParamMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((params) => {
        const token = params.get('token');

        if (!token) {
          this.invitationState.reset();
          this.missingToken = true;
          return;
        }

        this.missingToken = false;
        this.invitationState.validateInvitation(token);
      });

    this.destroyRef.onDestroy(() => this.invitationState.reset());
  }

  protected isMemberOutcome(code: string | null): boolean {
    return !!code && MEMBER_CODES.has(code);
  }

  protected onContinue(): void {
    this.invitationState.continueToAuth();
  }

  protected onAcceptInvitation(): void {
    this.invitationState.acceptInvitation();
  }

  protected onSwitchAccount(): void {
    this.invitationState.switchAccount();
  }
}
