import { computed, Injectable, signal } from '@angular/core';
import { BehaviorSubject, distinctUntilChanged, Subscription } from 'rxjs';

import { OrganizationService } from '../service/organization.service';
import { AuthState } from './auth.state';
import { Organization } from '../interfaces/invitation.interface';

export type WorkspaceLoadStatus = 'idle' | 'loading' | 'ready' | 'error';

/**
 * - `selected`: the requested workspace is accessible and now current.
 * - `unavailable`: it was requested but is not in the accessible list.
 * - `fallback`: nothing specific was requested; a default was chosen.
 * - `superseded`: a newer load started before this one finished.
 */
export type WorkspaceLoadResult = 'selected' | 'unavailable' | 'fallback' | 'error' | 'superseded';

const STORAGE_PREFIX = 'worksphere.workspace.';

// Backend answers on organization-scoped routes meaning the caller lost
// access to that organization (removed, suspended or organization disabled).
export const WORKSPACE_ACCESS_LOST_CODES = new Set([
  'ORGANIZATION_MEMBERSHIP_NOT_FOUND',
  'ORGANIZATION_NOT_FOUND',
  'ORGANIZATION_INACTIVE',
]);

/**
 * The workspaces the signed-in user can access and the one currently
 * selected. The list comes from the backend, which only returns active
 * memberships of active organizations; every organization-scoped request is
 * still authorized server-side, so this is navigation state, not security.
 */
@Injectable({
  providedIn: 'root',
})
export class WorkspaceState {
  private readonly workspacesSignal = signal<Organization[]>([]);
  private readonly statusSignal = signal<WorkspaceLoadStatus>('idle');
  private readonly errorSignal = signal<string | null>(null);
  private readonly currentIdSignal = signal<string | null>(null);

  readonly workspaces = this.workspacesSignal.asReadonly();
  readonly status = this.statusSignal.asReadonly();
  readonly error = this.errorSignal.asReadonly();
  readonly currentId = this.currentIdSignal.asReadonly();

  readonly current = computed(
    () => this.workspacesSignal().find((org) => org.id === this.currentIdSignal()) ?? null,
  );
  readonly isEmpty = computed(
    () => this.statusSignal() === 'ready' && this.workspacesSignal().length === 0,
  );

  // Synchronous stream of selection changes for pages that load
  // workspace-scoped data (switchMap cancels the previous workspace's requests).
  private readonly currentIdSubject = new BehaviorSubject<string | null>(null);
  readonly currentId$ = this.currentIdSubject.pipe(distinctUntilChanged());

  private userId: string | null = null;
  private loadRequestId = 0;
  private loadSubscription: Subscription | null = null;
  private resolvePendingLoad: ((result: WorkspaceLoadResult) => void) | null = null;

  constructor(
    private readonly organizationService: OrganizationService,
    authState: AuthState,
  ) {
    // Signing out, or signing in as someone else, must never leave the
    // previous user's workspaces or selection behind.
    authState.user$.subscribe((user) => {
      const nextUserId = user?.id ?? null;

      if (nextUserId !== this.userId) {
        this.reset();
        this.userId = nextUserId;
      }
    });
  }

  /**
   * Fetches the accessible workspaces and resolves the selection:
   * the requested id if accessible, else the current one, else the last one
   * used on this device, else the first. A newer call supersedes an older one.
   */
  load(requestedId: string | null = null): Promise<WorkspaceLoadResult> {
    this.cancelLoad();

    const requestId = ++this.loadRequestId;

    this.statusSignal.set('loading');
    this.errorSignal.set(null);

    return new Promise<WorkspaceLoadResult>((resolve) => {
      this.resolvePendingLoad = resolve;

      this.loadSubscription = this.organizationService.listOrganizations().subscribe({
        next: (res) => {
          if (requestId !== this.loadRequestId) return;

          const workspaces = res.data ?? [];
          const has = (id: string | null) => !!id && workspaces.some((org) => org.id === id);

          const nextId =
            [requestedId, this.currentIdSignal(), this.readStoredId()].find(has) ??
            workspaces[0]?.id ??
            null;

          this.workspacesSignal.set(workspaces);
          this.statusSignal.set('ready');
          this.setCurrent(nextId);

          this.finishLoad(
            requestedId ? (has(requestedId) ? 'selected' : 'unavailable') : 'fallback',
          );
        },
        error: (err) => {
          if (requestId !== this.loadRequestId) return;

          // Keep what was loaded before: a failed refresh should not blank
          // a working shell.
          this.statusSignal.set('error');
          this.errorSignal.set(err?.error?.message || 'Could not load your workspaces.');
          this.finishLoad('error');
        },
      });
    });
  }

  /** Switches to an accessible workspace; false for an unknown id. */
  select(organizationId: string): boolean {
    if (!this.workspacesSignal().some((org) => org.id === organizationId)) {
      return false;
    }

    this.setCurrent(organizationId);
    return true;
  }

  /**
   * Called when the backend rejects a request for a workspace the user no
   * longer has access to. Reloads the list; the selection falls back to an
   * accessible workspace. Returns true when access was really lost.
   */
  async handleAccessLost(organizationId: string): Promise<boolean> {
    if (organizationId !== this.currentIdSignal()) {
      return false;
    }

    const result = await this.load();

    return result !== 'error' && result !== 'superseded' && !this.select(organizationId);
  }

  reset(): void {
    this.cancelLoad();
    this.loadRequestId++;
    this.workspacesSignal.set([]);
    this.statusSignal.set('idle');
    this.errorSignal.set(null);
    this.currentIdSignal.set(null);
    this.currentIdSubject.next(null);
  }

  private setCurrent(organizationId: string | null): void {
    this.currentIdSignal.set(organizationId);
    this.currentIdSubject.next(organizationId);

    if (organizationId) {
      this.storeId(organizationId);
    }
  }

  private cancelLoad(): void {
    this.loadSubscription?.unsubscribe();
    this.loadSubscription = null;
    this.finishLoad('superseded');
  }

  private finishLoad(result: WorkspaceLoadResult): void {
    const resolve = this.resolvePendingLoad;
    this.resolvePendingLoad = null;
    resolve?.(result);
  }

  // The last selection is a per-user, per-device convenience; storage may be
  // unavailable (private mode, blocked site data) and is never required.
  private readStoredId(): string | null {
    if (!this.userId) return null;

    try {
      return localStorage.getItem(STORAGE_PREFIX + this.userId);
    } catch {
      return null;
    }
  }

  private storeId(organizationId: string): void {
    if (!this.userId) return;

    try {
      localStorage.setItem(STORAGE_PREFIX + this.userId, organizationId);
    } catch {
      // Ignore: selection still works for this session.
    }
  }
}
