import { Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { catchError, map, of, startWith, Subject, switchMap } from 'rxjs';

import { InvitationService } from '../../service/invitation.service';
import { InvitationListItem } from '../../interfaces/invitation.interface';
import { AuthState } from '../../state/auth.state';
import { WORKSPACE_ACCESS_LOST_CODES, WorkspaceState } from '../../state/workspace.state';
import { ToastService } from '../../shared/toast/toast.service';
import { EmptyStateComponent } from '../../shared/ui/empty-state.component';
import { TableSkeletonComponent } from '../../shared/ui/skeleton.component';
import { IconComponent } from '../../shared/ui/icon.component';

// Backend maximum page size for the invitation list.
export const MEMBERS_FETCH_LIMIT = 100;

interface MembersView {
  organizationId: string | null;
  loading: boolean;
  error: string | null;
  joined: InvitationListItem[];
  total: number;
}

const EMPTY_VIEW: MembersView = {
  organizationId: null,
  loading: false,
  error: null,
  joined: [],
  total: 0,
};

/**
 * There is no member-directory endpoint yet, so this page lists only what
 * the API can vouch for: the signed-in user (the organization list only
 * returns active memberships) and people who joined by accepting an
 * invitation. Roles are not shown because the API does not expose them.
 */
@Component({
  selector: 'app-members',
  imports: [DatePipe, RouterLink, EmptyStateComponent, TableSkeletonComponent, IconComponent],
  templateUrl: './members.component.html',
})
export class MembersComponent implements OnInit {
  private readonly invitationService = inject(InvitationService);
  private readonly workspaceState = inject(WorkspaceState);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly workspace = this.workspaceState.current;
  protected readonly workspaceStatus = this.workspaceState.status;
  protected readonly workspaceError = this.workspaceState.error;
  protected readonly user = toSignal(inject(AuthState).user$, { initialValue: null });

  protected readonly view = signal<MembersView>(EMPTY_VIEW);

  /** Accepted invitations other than the signed-in user's own. */
  protected readonly others = computed(() => {
    const email = this.user()?.email?.toLowerCase();
    return this.view().joined.filter((invitation) => invitation.email.toLowerCase() !== email);
  });

  protected readonly truncated = computed(() => this.view().total > this.view().joined.length);

  private readonly retry$ = new Subject<void>();

  ngOnInit(): void {
    // switchMap cancels the previous workspace's request, so a slow response
    // can never render under a newly selected workspace.
    this.workspaceState.currentId$
      .pipe(
        switchMap((organizationId) =>
          this.retry$.pipe(
            startWith(undefined),
            switchMap(() => this.load(organizationId)),
          ),
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((view) => this.view.set(view));
  }

  protected retry(): void {
    this.retry$.next();
  }

  protected retryWorkspaces(): void {
    this.workspaceState.load();
  }

  private load(organizationId: string | null) {
    if (!organizationId) {
      return of(EMPTY_VIEW);
    }

    return this.invitationService
      .listInvitations(organizationId, 'ACCEPTED', { limit: MEMBERS_FETCH_LIMIT, offset: 0 })
      .pipe(
        map(
          (res): MembersView => ({
            organizationId,
            loading: false,
            error: null,
            joined: res.data.items,
            total: res.data.total,
          }),
        ),
        catchError((err) => {
          if (WORKSPACE_ACCESS_LOST_CODES.has(err?.error?.code)) {
            this.workspaceState.handleAccessLost(organizationId).then((lost) => {
              if (lost) this.toast.error('You no longer have access to that workspace.');
            });
          }

          return of<MembersView>({
            ...EMPTY_VIEW,
            organizationId,
            error: err?.error?.message || 'Could not load members.',
          });
        }),
        startWith<MembersView>({ ...EMPTY_VIEW, organizationId, loading: true }),
      );
  }
}
