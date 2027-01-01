import { Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { catchError, map, of, startWith, switchMap } from 'rxjs';

import { InvitationService } from '../../service/invitation.service';
import { AuthState } from '../../state/auth.state';
import { WorkspaceState } from '../../state/workspace.state';
import { EmptyStateComponent } from '../../shared/ui/empty-state.component';
import { PageSkeletonComponent } from '../../shared/ui/skeleton.component';
import { IconComponent } from '../../shared/ui/icon.component';

interface PendingInvitations {
  organizationId: string | null;
  loading: boolean;
  count: number | null;
}

@Component({
  selector: 'app-dashboard',
  imports: [RouterLink, EmptyStateComponent, PageSkeletonComponent, IconComponent],
  templateUrl: './dashboard.component.html',
  styleUrl: './dashboard.component.css',
})
export class DashboardComponent implements OnInit {
  private readonly invitationService = inject(InvitationService);
  private readonly workspaceState = inject(WorkspaceState);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly workspace = this.workspaceState.current;
  protected readonly workspaceStatus = this.workspaceState.status;
  protected readonly workspaceError = this.workspaceState.error;
  private readonly user = toSignal(inject(AuthState).user$, { initialValue: null });

  protected readonly greeting = computed(() => {
    const name = this.user()?.firstName?.trim();
    return name ? `Welcome, ${name}` : 'Welcome';
  });

  /** Live count from the invitation list API; null when it could not be loaded. */
  protected readonly pending = signal<PendingInvitations>({
    organizationId: null,
    loading: false,
    count: null,
  });

  ngOnInit(): void {
    this.workspaceState.currentId$
      .pipe(
        switchMap((organizationId) => {
          if (!organizationId) {
            return of<PendingInvitations>({ organizationId, loading: false, count: null });
          }

          return this.invitationService
            .listInvitations(organizationId, 'PENDING', { limit: 1, offset: 0 })
            .pipe(
              map((res): PendingInvitations => ({ organizationId, loading: false, count: res.data.total })),
              catchError(() => of<PendingInvitations>({ organizationId, loading: false, count: null })),
              startWith<PendingInvitations>({ organizationId, loading: true, count: null }),
            );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((pending) => this.pending.set(pending));
  }

  protected retryWorkspaces(): void {
    this.workspaceState.load();
  }
}
