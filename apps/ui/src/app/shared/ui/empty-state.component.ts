import { ChangeDetectionStrategy, Component, input } from '@angular/core';

import { IconComponent, IconName } from './icon.component';

/** Bordered placeholder for empty lists; actions are projected. */
@Component({
  selector: 'app-empty-state',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (icon(); as icon) {
      <span class="empty-icon"><app-icon [name]="icon" [size]="18" /></span>
    }
    <p class="empty-title">{{ title() }}</p>
    @if (description()) {
      <p class="empty-description">{{ description() }}</p>
    }
    <div class="empty-actions"><ng-content /></div>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 4px;
      padding: 40px 16px;
      border: 1px dashed var(--ws-border);
      border-radius: var(--ws-radius);
      text-align: center;
    }
    .empty-icon {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 36px;
      height: 36px;
      margin-bottom: 8px;
      border-radius: var(--ws-radius);
      background: var(--ws-sidebar);
      color: var(--ws-text-secondary);
    }
    .empty-title {
      font-weight: 500;
    }
    .empty-description {
      max-width: 420px;
      color: var(--ws-text-secondary);
      font-size: var(--ws-text-sm);
    }
    .empty-actions:not(:empty) {
      margin-top: 12px;
    }
  `,
})
export class EmptyStateComponent {
  readonly title = input.required<string>();
  readonly description = input<string>();
  readonly icon = input<IconName>();
}
