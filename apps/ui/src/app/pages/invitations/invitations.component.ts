import { Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Observable, Subscription } from 'rxjs';

import { InvitationService } from '../../service/invitation.service';
import {
  InvitationListItem,
  InvitationStatusFilter,
  RecipientError,
  RecipientErrorCode,
} from '../../interfaces/invitation.interface';
import { WORKSPACE_ACCESS_LOST_CODES, WorkspaceState } from '../../state/workspace.state';
import { ToastService } from '../../shared/toast/toast.service';
import { ConfirmService } from '../../shared/dialog/confirm-dialog.component';
import { EmptyStateComponent } from '../../shared/ui/empty-state.component';
import { SpinnerComponent } from '../../shared/ui/spinner.component';
import { TableSkeletonComponent } from '../../shared/ui/skeleton.component';
import { StatusBadgeComponent } from '../../shared/ui/status-badge.component';
import { IconComponent } from '../../shared/ui/icon.component';

export const MAX_RECIPIENTS = 20;

export const INVITATIONS_PAGE_SIZE = 20;

// Same rule of thumb as the browser's type="email" check; the backend
// validates authoritatively.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Partial: the backend may introduce codes this UI does not know yet.
export const RECIPIENT_ERROR_LABELS: Partial<Record<RecipientErrorCode, string>> = {
  INVALID_EMAIL: 'Not a valid email address',
  SELF_INVITATION: 'You cannot invite yourself',
  ALREADY_MEMBER: 'Already a member of this workspace',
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

export type RowAction = 'resend' | 'revoke' | 'reinvite';

@Component({
  selector: 'app-invitations',
  imports: [
    FormsModule,
    DatePipe,
    EmptyStateComponent,
    SpinnerComponent,
    TableSkeletonComponent,
    StatusBadgeComponent,
    IconComponent,
  ],
  templateUrl: './invitations.component.html',
  styleUrl: './invitations.component.css',
})
export class InvitationsComponent implements OnInit {
  private readonly invitationService = inject(InvitationService);
  private readonly workspaceState = inject(WorkspaceState);
  private readonly toast = inject(ToastService);
  private readonly confirmService = inject(ConfirmService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly maxRecipients = MAX_RECIPIENTS;
  protected readonly recipientErrorLabels = RECIPIENT_ERROR_LABELS;
  protected readonly statusFilters: Array<{ label: string; value: InvitationStatusFilter | '' }> = [
    { label: 'All', value: '' },
    { label: 'Pending', value: 'PENDING' },
    { label: 'Accepted', value: 'ACCEPTED' },
    { label: 'Expired', value: 'EXPIRED' },
    { label: 'Revoked', value: 'REVOKED' },
  ];

  protected readonly workspace = this.workspaceState.current;
  protected readonly workspaceStatus = this.workspaceState.status;
  protected readonly workspaceError = this.workspaceState.error;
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
  /** Row id -> the action in flight, so its own button shows the spinner. */
  protected readonly busyRows = signal<ReadonlyMap<string, RowAction>>(new Map());

  // Paging over the backend limit/offset; reset on workspace/filter change.
  protected readonly pageSize = INVITATIONS_PAGE_SIZE;
  protected readonly offset = signal(0);
  protected readonly total = signal(0);
  protected readonly pageStart = computed(() => (this.total() === 0 ? 0 : this.offset() + 1));
  protected readonly pageEnd = computed(() =>
    Math.min(this.offset() + this.invitations().length, this.total()),
  );
  protected readonly hasPreviousPage = computed(() => this.offset() > 0);
  protected readonly hasNextPage = computed(() => this.offset() + this.pageSize < this.total());

  private listRequestId = 0;
  private listSubscription: Subscription | null = null;

  // Bumped on every workspace switch. In-flight create/revoke/resend
  // requests of the previous workspace are cancelled and, should a response
  // still arrive, ignored, so they cannot show messages, clear the draft or
  // reload the list of the newly selected workspace.
  private organizationGeneration = 0;
  private mutations = new Subscription();

  ngOnInit(): void {
    this.destroyRef.onDestroy(() => {
      this.mutations.unsubscribe();
      this.listSubscription?.unsubscribe();
    });

    this.workspaceState.currentId$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((organizationId) => this.onWorkspaceChanged(organizationId));
  }

  protected onWorkspaceChanged(organizationId: string | null): void {
    // Drop everything that belongs to the previous workspace, including the
    // unsent email draft and any in-flight request.
    this.organizationGeneration++;
    this.mutations.unsubscribe();
    this.mutations = new Subscription();
    this.listSubscription?.unsubscribe();
    this.listRequestId++;

    this.selectedOrganizationId.set(organizationId);
    this.emailsInput.set('');
    this.submitting.set(false);
    this.busyRows.set(new Map());
    this.recipientErrors.set([]);
    this.submitError.set(null);
    this.submitSuccess.set(null);
    this.invitations.set([]);
    this.listError.set(null);
    this.listLoading.set(false);
    this.total.set(0);
    this.offset.set(0);
    this.statusFilter.set('');

    this.loadInvitations();
  }

  protected setStatusFilter(value: InvitationStatusFilter | ''): void {
    this.statusFilter.set(value);
    this.offset.set(0);
    this.loadInvitations();
  }

  protected nextPage(): void {
    if (!this.hasNextPage() || this.listLoading()) return;
    this.offset.set(this.offset() + this.pageSize);
    this.loadInvitations();
  }

  protected previousPage(): void {
    if (!this.hasPreviousPage() || this.listLoading()) return;
    this.offset.set(Math.max(this.offset() - this.pageSize, 0));
    this.loadInvitations();
  }

  protected loadInvitations(): void {
    const organizationId = this.selectedOrganizationId();

    if (!organizationId) {
      return;
    }

    // Ignore responses of superseded requests (workspace/filter/page changes).
    this.listSubscription?.unsubscribe();
    const requestId = ++this.listRequestId;
    const offset = this.offset();

    this.listLoading.set(true);
    this.listError.set(null);

    this.listSubscription = this.invitationService
      .listInvitations(organizationId, this.statusFilter() || undefined, {
        limit: this.pageSize,
        offset,
      })
      .subscribe({
        next: (res) => {
          if (requestId !== this.listRequestId) return;

          // The page emptied (e.g. its last row was revoked under a filter):
          // step back to the last page that still has rows.
          if (res.data.items.length === 0 && offset > 0 && res.data.total > 0) {
            const lastPage = Math.floor((res.data.total - 1) / this.pageSize) * this.pageSize;
            this.offset.set(Math.min(lastPage, offset - this.pageSize));
            this.loadInvitations();
            return;
          }

          this.invitations.set(res.data.items);
          this.total.set(res.data.total);
          this.listLoading.set(false);
        },
        error: (err) => {
          if (requestId !== this.listRequestId) return;
          this.invitations.set([]);
          this.total.set(0);
          this.listLoading.set(false);
          this.listError.set(errorMessage(err, 'Could not load invitations.'));
          this.checkAccess(organizationId, err);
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
    this.runRowAction(
      invitation,
      'reinvite',
      () => this.invitationService.createInvitations(invitation.organizationId, [invitation.email]),
      `A new invitation was sent to ${invitation.email}.`,
    );
  }

  protected confirmRevoke(invitation: InvitationListItem): void {
    if (this.isBusy(invitation.id)) return;

    const generation = this.organizationGeneration;

    this.mutations.add(
      this.confirmService
        .confirm({
          title: 'Revoke invitation?',
          message: `The invitation link sent to ${invitation.email} will stop working. You can invite them again later.`,
          confirmLabel: 'Revoke invitation',
          destructive: true,
        })
        .subscribe((confirmed) => {
          if (confirmed && this.isCurrent(generation)) {
            this.revoke(invitation);
          }
        }),
    );
  }

  protected revoke(invitation: InvitationListItem): void {
    this.runRowAction(
      invitation,
      'revoke',
      () => this.invitationService.revokeInvitation(invitation.organizationId, invitation.id),
      `Invitation for ${invitation.email} was revoked.`,
    );
  }

  protected resend(invitation: InvitationListItem): void {
    this.runRowAction(
      invitation,
      'resend',
      () => this.invitationService.resendInvitation(invitation.organizationId, invitation.id),
      `Invitation resent to ${invitation.email}. The previous link no longer works.`,
    );
  }

  protected isBusy(invitationId: string): boolean {
    return this.busyRows().has(invitationId);
  }

  protected busyAction(invitationId: string): RowAction | null {
    return this.busyRows().get(invitationId) ?? null;
  }

  protected retryWorkspaces(): void {
    this.workspaceState.load();
  }

  /** True while the workspace a mutation was started for is still selected. */
  private isCurrent(generation: number): boolean {
    return generation === this.organizationGeneration;
  }

  private sendInvitations(organizationId: string, emails: string[], onSuccess: () => void): void {
    const generation = this.organizationGeneration;

    this.submitting.set(true);
    this.submitError.set(null);
    this.recipientErrors.set([]);
    this.submitSuccess.set(null);

    this.mutations.add(
      this.invitationService.createInvitations(organizationId, emails).subscribe({
        next: (res) => {
          if (!this.isCurrent(generation)) return;
          this.submitting.set(false);
          const count = res.data.invited;
          const text = `${count} invitation${count === 1 ? '' : 's'} sent.`;
          this.submitSuccess.set(text);
          this.toast.success(text);
          onSuccess();
          this.loadInvitations();
        },
        error: (err) => {
          if (!this.isCurrent(generation)) return;
          this.submitting.set(false);

          const errors = err?.error?.data?.errors as RecipientError[] | undefined;

          if (err?.error?.code === 'INVITATION_VALIDATION_FAILED' && errors?.length) {
            // All-or-nothing: nothing was sent; show what to fix per recipient.
            this.recipientErrors.set(errors);
            this.submitError.set('No invitations were sent. Fix the recipients below and try again.');
            return;
          }

          this.submitError.set(errorMessage(err, 'Could not send invitations. Please try again.'));
          this.checkAccess(organizationId, err);
        },
      }),
    );
  }

  private runRowAction(
    invitation: InvitationListItem,
    action: RowAction,
    request: () => Observable<unknown>,
    successText: string,
  ): void {
    // Prevents double submission per row; the backend serializes anyway.
    if (this.isBusy(invitation.id)) {
      return;
    }

    const generation = this.organizationGeneration;

    this.setBusy(invitation.id, action);

    this.mutations.add(
      request().subscribe({
        next: () => {
          if (!this.isCurrent(generation)) return;
          this.setBusy(invitation.id, null);
          this.toast.success(successText);
          this.loadInvitations();
        },
        error: (err) => {
          if (!this.isCurrent(generation)) return;
          this.setBusy(invitation.id, null);

          const recipientError = (err?.error?.data?.errors as RecipientError[] | undefined)?.[0];
          const text = recipientError
            ? `${recipientError.email}: ${RECIPIENT_ERROR_LABELS[recipientError.code] ?? recipientError.code}`
            : errorMessage(err, 'The action failed. Please try again.');

          this.toast.error(text);
          // State may have changed underneath us (e.g. accepted meanwhile).
          this.loadInvitations();
          this.checkAccess(invitation.organizationId, err);
        },
      }),
    );
  }

  /** The backend rejected the workspace itself: refresh the accessible list. */
  private checkAccess(organizationId: string, err: any): void {
    if (WORKSPACE_ACCESS_LOST_CODES.has(err?.error?.code)) {
      this.workspaceState.handleAccessLost(organizationId).then((lost) => {
        if (lost) {
          this.toast.error('You no longer have access to that workspace.');
        }
      });
    }
  }

  private setBusy(invitationId: string, action: RowAction | null): void {
    const next = new Map(this.busyRows());
    if (action) next.set(invitationId, action);
    else next.delete(invitationId);
    this.busyRows.set(next);
  }
}
