import { Component, inject, input, output, signal } from '@angular/core';
import { ActivatedRoute, NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';

import { WorkspaceState } from '../../state/workspace.state';
import { IconComponent } from '../../shared/ui/icon.component';

@Component({
  selector: 'app-topbar',
  imports: [IconComponent],
  templateUrl: './topbar.component.html',
  styleUrl: './topbar.component.css',
})
export class TopbarComponent {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  protected readonly workspace = inject(WorkspaceState).current;

  readonly navOpen = input(false);
  readonly toggleNav = output<void>();

  protected readonly title = signal('Overview');

  constructor() {
    this.updateTitle();

    this.router.events
      .pipe(filter((event) => event instanceof NavigationEnd))
      .subscribe(() => this.updateTitle());
  }

  private updateTitle(): void {
    let active = this.route;

    while (active.firstChild) {
      active = active.firstChild;
    }

    this.title.set((active?.snapshot?.data['title'] as string) ?? 'Overview');
  }
}
