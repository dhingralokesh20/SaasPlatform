import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { Observable } from 'rxjs';

import { InvitationService } from '../../service/invitation.service';
import {
  InvitationListItem,
  InvitationStatusFilter,
  Organization,
  RecipientError,
  RecipientErrorCode,
} from '../../interfaces/invitation.interface';

export const MAX_RECIPIENTS = 20;

// Same rule of thumb as the browser's type="email" check; the backend
// validates authoritatively.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Partial: the backend may introduce codes this UI does not know yet.
export const RECIPIENT_ERROR_LABELS: Partial<Record<RecipientErrorCode, string>> = {
  INVALID_EMAIL: 'Not a valid email address',
  SELF_INVITATION: 'You cannot invite yourself',
  ALREADY_MEMBER: 'Already a member of this organization',
  MEMBERSHIP_SUSPENDED: 'Membership is suspended; an administrator must reinstate it',
  ALREADY_INVITED: 'Already has a pending invitation',
};

/** Splits pasted input on commas, semicolons and whitespace; normalizes and dedupes. */
export function parseRecipients(input: string): string[] {
  return [
    ...new Set(
      input
        .split(/[\s,;]+/)
        .map((email) => email.trim().toLowerCase())
        .filter(Boolean),
    ),
  ];
}

const errorMessage = (err: any, fallback: string) => err?.error?.message || fallback;

@Component({
  selector: 'app-members',
  imports: [FormsModule, DatePipe],
  templateUrl: './members.component.html',
  styleUrls: ['../page.css', './members.component.css'],
})
export class MembersComponent implements OnInit {
  private readonly invitationService = inject(InvitationService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  protected readonly maxRecipients = MAX_RECIPIENTS;
  protected readonly recipientErrorLabels = RECIPIENT_ERROR_LABELS;
  protected readonly statusFilters: Array<{ label: string; value: InvitationStatusFilter | '' }> = [
    { label: 'All', value: '' },
    { label: 'Pending', value: 'PENDING' },
    { label: 'Accepted', value: 'ACCEPTED' },
    { label: 'Expired', value: 'EXPIRED' },
    { label: 'Revoked', value: 'REVOKED' },
  ];

  // Organizations
  protected readonly organizations = signal<Organization[]>([]);
  protected readonly organizationsLoading = signal(true);
  protected readonly organizationsError = signal<string | null>(null);
  protected readonly selectedOrganizationId = signal<string | null>(null);

  // Invite form
  protected readonly emailsInput = signal('');
  protected readonly recipients = computed(() => parseRecipients(this.emailsInput()));
  protected readonly invalidRecipients = computed(() =>
    this.recipients().filter((email) => !EMAIL_PATTERN.test(email)),
  );
  protected readonly tooManyRecipients = computed(() => this.recipients().length > MAX_RECIPIENTS);
  protected readonly canSubmit = computed(
    () =>
      !!this.selectedOrganizationId() &&
      this.recipients().length > 0 &&
      !this.tooManyRecipients() &&
      this.invalidRecipients().length === 0 &&
      !this.submitting(),
  );
  protected readonly submitting = signal(false);
  protected readonly submitError = signal<string | null>(null);
  protected readonly recipientErrors = signal<RecipientError[]>([]);
  protected readonly submitSuccess = signal<string | null>(null);

  // Invitation list
  protected readonly invitations = signal<InvitationListItem[]>([]);
  protected readonly listLoading = signal(false);
  protected readonly listError = signal<string | null>(null);
  protected readonly statusFilter = signal<InvitationStatusFilter | ''>('');
  protected readonly busyInvitationIds = signal<ReadonlySet<string>>(new Set());
  protected readonly rowMessage = signal<{ id: string; text: string; error: boolean } | null>(null);

  private listRequestId = 0;

  ngOnInit(): void {
    this.loadOrganizations();
  }

  protected loadOrganizations(): void {
    this.organizationsLoading.set(true);
    this.organizationsError.set(null);

    this.invitationService.listOrganizations().subscribe({
      next: (res) => {
        const organizations = res.data ?? [];
        this.organizations.set(organizations);
        this.organizationsLoading.set(false);

        const requested = this.route.snapshot.queryParamMap.get('organizationId');
        const initial =
          organizations.find((org) => org.id === requested) ?? organizations[0] ?? null;

        if (initial) {
          this.selectOrganization(initial.id);
        }
      },
      error: (err) => {
        this.organizationsLoading.set(false);
        this.organizationsError.set(errorMessage(err, 'Could not load your organizations.'));
      },
    });
  }

  protected selectOrganization(organizationId: string): void {
    this.selectedOrganizationId.set(organizationId);
    this.recipientErrors.set([]);
    this.submitError.set(null);
    this.submitSuccess.set(null);
    this.rowMessage.set(null);

    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { organizationId },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });

    this.loadInvitations();
  }

  protected setStatusFilter(value: InvitationStatusFilter | ''): void {
    this.statusFilter.set(value);
    this.loadInvitations();
  }

  protected loadInvitations(): void {
    const organizationId = this.selectedOrganizationId();

    if (!organizationId) {
      return;
    }

    // Ignore responses of superseded requests (organization/filter changes).
    const requestId = ++this.listRequestId;

    this.listLoading.set(true);
    this.listError.set(null);

    this.invitationService
      .listInvitations(organizationId, this.statusFilter() || undefined)
      .subscribe({
        next: (res) => {
          if (requestId !== this.listRequestId) return;
          this.invitations.set(res.data.items);
          this.listLoading.set(false);
        },
        error: (err) => {
          if (requestId !== this.listRequestId) return;
          this.invitations.set([]);
          this.listLoading.set(false);
          this.listError.set(errorMessage(err, 'Could not load invitations.'));
        },
      });
  }

  protected onEmailsInput(value: string): void {
    this.emailsInput.set(value);
    this.recipientErrors.set([]);
    this.submitError.set(null);
    this.submitSuccess.set(null);
  }

  protected submitInvitations(): void {
    const organizationId = this.selectedOrganizationId();

    if (!organizationId || !this.canSubmit()) {
      return;
    }

    this.sendInvitations(organizationId, this.recipients(), () => {
      this.emailsInput.set('');
    });
  }

  /** Re-invites the recipient of an expired or revoked invitation. */
  protected reinvite(invitation: InvitationListItem): void {
    this.runRowAction(invitation, () =>
      this.invitationService.createInvitations(invitation.organizationId, [invitation.email]),
      `A new invitation was sent to ${invitation.email}.`,
    );
  }

  protected revoke(invitation: InvitationListItem): void {
    this.runRowAction(
      invitation,
      () => this.invitationService.revokeInvitation(invitation.organizationId, invitation.id),
      `Invitation for ${invitation.email} was revoked.`,
    );
  }

  protected resend(invitation: InvitationListItem): void {
    this.runRowAction(
      invitation,
      () => this.invitationService.resendInvitation(invitation.organizationId, invitation.id),
      `Invitation resent to ${invitation.email}. The previous link no longer works.`,
    );
  }

  protected isBusy(invitationId: string): boolean {
    return this.busyInvitationIds().has(invitationId);
  }

  private sendInvitations(organizationId: string, emails: string[], onSuccess: () => void): void {
    this.submitting.set(true);
    this.submitError.set(null);
    this.recipientErrors.set([]);
    this.submitSuccess.set(null);

    this.invitationService.createInvitations(organizationId, emails).subscribe({
      next: (res) => {
        this.submitting.set(false);
        const count = res.data.invited;
        this.submitSuccess.set(`${count} invitation${count === 1 ? '' : 's'} sent.`);
        onSuccess();
        this.loadInvitations();
      },
      error: (err) => {
        this.submitting.set(false);

        const errors = err?.error?.data?.errors as RecipientError[] | undefined;

        if (err?.error?.code === 'INVITATION_VALIDATION_FAILED' && errors?.length) {
          // All-or-nothing: nothing was sent; show what to fix per recipient.
          this.recipientErrors.set(errors);
          this.submitError.set('No invitations were sent. Fix the recipients below and try again.');
          return;
        }

        this.submitError.set(errorMessage(err, 'Could not send invitations. Please try again.'));
      },
    });
  }

  private runRowAction(
    invitation: InvitationListItem,
    request: () => Observable<unknown>,
    successText: string,
  ): void {
    // Prevents double submission per row; the backend serializes anyway.
    if (this.isBusy(invitation.id)) {
      return;
    }

    this.setBusy(invitation.id, true);
    this.rowMessage.set(null);

    request().subscribe({
      next: () => {
        this.setBusy(invitation.id, false);
        this.rowMessage.set({ id: invitation.id, text: successText, error: false });
        this.loadInvitations();
      },
      error: (err) => {
        this.setBusy(invitation.id, false);

        const recipientError = (err?.error?.data?.errors as RecipientError[] | undefined)?.[0];
        const text = recipientError
          ? `${recipientError.email}: ${RECIPIENT_ERROR_LABELS[recipientError.code] ?? recipientError.code}`
          : errorMessage(err, 'The action failed. Please try again.');

        this.rowMessage.set({ id: invitation.id, text, error: true });
        // State may have changed underneath us (e.g. accepted meanwhile).
        this.loadInvitations();
      },
    });
  }

  private setBusy(invitationId: string, busy: boolean): void {
    const next = new Set(this.busyInvitationIds());
    if (busy) next.add(invitationId);
    else next.delete(invitationId);
    this.busyInvitationIds.set(next);
  }
}
