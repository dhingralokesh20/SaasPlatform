import { Component, computed, DestroyRef, effect, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';

import { SidebarComponent } from '../sidebar/sidebar.component';
import { TopbarComponent } from '../topbar/topbar.component';
import { WorkspaceState } from '../../state/workspace.state';
import { ToastService } from '../../shared/toast/toast.service';
import { PageSkeletonComponent } from '../../shared/ui/skeleton.component';

@Component({
  selector: 'app-dashboard-layout',
  imports: [RouterOutlet, SidebarComponent, TopbarComponent, PageSkeletonComponent],
  templateUrl: './dashboard-layout.component.html',
  styleUrl: './dashboard-layout.component.css',
  host: { '(document:keydown.escape)': 'closeNav()' },
})
export class DashboardLayoutComponent {
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly workspaceState = inject(WorkspaceState);
  private readonly toast = inject(ToastService);

  /** Mobile navigation drawer. */
  protected readonly navOpen = signal(false);

  /**
   * No workspace resolved yet (first load): pages would only render empty
   * shells, so the content area shows one skeleton instead. Once a workspace
   * exists this stays false; switching is handled by each page, and errors or
   * an empty list fall through to the pages and onboarding.
   */
  protected readonly initializing = computed(() => {
    const status = this.workspaceState.status();
    return !this.workspaceState.current() && (status === 'idle' || status === 'loading');
  });

  constructor() {
    // The navigation that activates the shell ends after it is created, so
    // its NavigationEnd (with any ?organizationId) is still received here.
    this.router.events
      .pipe(
        filter((event): event is NavigationEnd => event instanceof NavigationEnd),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((event) => {
        this.navOpen.set(false);
        this.handleUrl(event.urlAfterRedirects);
      });

    // No workspace yet (new account, or access to the last one lost):
    // creating one is the only useful next step.
    effect(() => {
      if (this.workspaceState.isEmpty()) {
        this.router.navigate(['/onboarding'], { replaceUrl: true });
      }
    });
  }

  protected toggleNav(): void {
    this.navOpen.update((open) => !open);
  }

  protected closeNav(): void {
    this.navOpen.set(false);
  }

  /**
   * `?organizationId=` (set after accepting an invitation or creating a
   * workspace, or from a shared link) selects that workspace once and is
   * then removed, so a later switch is not undone by a stale URL.
   * `?joined` marks a just-accepted invitation. Its value is never shown:
   * the confirmation names the workspace from the backend list, so a
   * crafted link cannot make the app claim the user joined something.
   */
  private handleUrl(url: string): void {
    const params = this.router.parseUrl(url).queryParamMap;
    const requestedId = params.get('organizationId');
    const joined = params.has('joined');

    if (!requestedId && !joined) {
      if (this.workspaceState.status() === 'idle') {
        this.workspaceState.load();
      }
      return;
    }

    if (requestedId) {
      const confirmJoin = () => {
        const name = this.workspaceState.current()?.name;
        if (joined && name) this.toast.success(`You joined ${name}.`);
      };

      if (this.workspaceState.select(requestedId)) {
        confirmJoin();
      } else {
        // Unknown locally: the list may predate the new membership.
        this.workspaceState.load(requestedId).then((result) => {
          if (result === 'selected') {
            confirmJoin();
          } else if (result === 'unavailable') {
            this.toast.error(
              "That workspace isn't available. It may have been disabled, or you may no longer have access.",
            );
          }
        });
      }
    }

    this.router.navigate([], {
      queryParams: { organizationId: null, joined: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }
}
