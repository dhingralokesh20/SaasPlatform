import { Component, inject, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';

import { InvitationState } from '../../state/invitation.state';

@Component({
  selector: 'app-accept-invitation',
  standalone: true,
  imports: [CommonModule, RouterLink, MatProgressSpinnerModule],
  templateUrl: './accept-invitation.component.html',
  styleUrl: './accept-invitation.component.css',
})
export class AcceptInvitationComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  protected readonly invitationState = inject(InvitationState);

  protected readonly loading$ = this.invitationState.loading$;
  protected readonly error$ = this.invitationState.error$;
  protected readonly context$ = this.invitationState.context$;

  protected readonly checkingUser$ = this.invitationState.checkingUser$;
  protected readonly checkUserError$ = this.invitationState.checkUserError$;

  protected missingToken = false;

  ngOnInit(): void {
    const token = this.route.snapshot.queryParamMap.get('token');

    if (!token) {
      this.missingToken = true;
      return;
    }

    this.invitationState.validateInvitation(token);
  }

  protected onContinue(): void {
    this.invitationState.continueToAuth();
  }

  protected onAcceptInvitation(): void {
    // Placeholder: the final acceptance API is implemented in a later step.
  }
}
