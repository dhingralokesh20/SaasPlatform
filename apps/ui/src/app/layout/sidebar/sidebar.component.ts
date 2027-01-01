import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Router, RouterLink, RouterLinkActive } from '@angular/router';
import { ConnectedPosition } from '@angular/cdk/overlay';
import {
  CdkMenu,
  CdkMenuGroup,
  CdkMenuItem,
  CdkMenuItemRadio,
  CdkMenuTrigger,
} from '@angular/cdk/menu';

import { AuthState } from '../../state/auth.state';
import { WorkspaceState } from '../../state/workspace.state';
import { IconComponent, IconName } from '../../shared/ui/icon.component';
import { LogoComponent } from '../../shared/ui/logo.component';
import { SpinnerComponent } from '../../shared/ui/spinner.component';

interface NavItem {
  label: string;
  path: string;
  icon: IconName;
  exact?: boolean;
}

@Component({
  selector: 'app-sidebar',
  imports: [
    RouterLink,
    RouterLinkActive,
    CdkMenu,
    CdkMenuGroup,
    CdkMenuItem,
    CdkMenuItemRadio,
    CdkMenuTrigger,
    IconComponent,
    LogoComponent,
    SpinnerComponent,
  ],
  templateUrl: './sidebar.component.html',
  styleUrl: './sidebar.component.css',
})
export class SidebarComponent {
  private readonly authState = inject(AuthState);
  private readonly router = inject(Router);
  protected readonly workspaceState = inject(WorkspaceState);

  // Projects and Settings are unfinished placeholders: their routes remain,
  // but they are not offered in navigation for the alpha.
  protected readonly navItems: NavItem[] = [
    { label: 'Overview', path: '/dashboard', icon: 'home', exact: true },
    { label: 'Members', path: '/members', icon: 'users' },
    { label: 'Invitations', path: '/invitations', icon: 'mail' },
  ];

  protected readonly switcherPositions: ConnectedPosition[] = [
    { originX: 'start', originY: 'bottom', overlayX: 'start', overlayY: 'top', offsetY: 4 },
  ];

  protected readonly accountPositions: ConnectedPosition[] = [
    { originX: 'start', originY: 'top', overlayX: 'start', overlayY: 'bottom', offsetY: -4 },
  ];

  protected readonly user = toSignal(this.authState.user$, { initialValue: null });
  protected readonly signingOut = this.authState.signingOut;

  protected readonly displayName = computed(() => {
    const user = this.user();
    const name = [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim();
    return name || user?.username || user?.email || 'Account';
  });

  protected readonly initials = computed(() => {
    const user = this.user();
    const source =
      [user?.firstName?.[0], user?.lastName?.[0]].filter(Boolean).join('') ||
      user?.email?.[0] ||
      '?';
    return source.toUpperCase();
  });

  protected workspaceInitial(name: string | undefined): string {
    return (name?.trim()[0] ?? '?').toUpperCase();
  }

  protected selectWorkspace(organizationId: string): void {
    this.workspaceState.select(organizationId);
  }

  protected retryWorkspaces(): void {
    this.workspaceState.load();
  }

  protected createWorkspace(): void {
    this.router.navigate(['/onboarding']);
  }

  protected onLogout(): void {
    this.authState.logout();
  }
}
