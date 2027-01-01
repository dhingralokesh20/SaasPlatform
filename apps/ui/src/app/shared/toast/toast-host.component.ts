import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { ToastService } from './toast.service';
import { IconComponent } from '../ui/icon.component';

@Component({
  selector: 'app-toast-host',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="toast-region" role="region" aria-label="Notifications">
      <!-- Polite region for confirmations, assertive one for failures. -->
      <div aria-live="polite" class="toast-stack">
        @for (toast of toasts(); track toast.id) {
          @if (toast.tone !== 'error') {
            <div class="toast" [class]="'toast toast--' + toast.tone" data-testid="toast">
              <app-icon [name]="toast.tone === 'success' ? 'check-circle' : 'info'" />
              <span class="toast-message">{{ toast.message }}</span>
              <button type="button" class="toast-close" aria-label="Dismiss" (click)="dismiss(toast.id)">
                <app-icon name="close" [size]="14" />
              </button>
            </div>
          }
        }
      </div>
      <div aria-live="assertive" class="toast-stack">
        @for (toast of toasts(); track toast.id) {
          @if (toast.tone === 'error') {
            <div class="toast toast--error" data-testid="toast">
              <app-icon name="alert-circle" />
              <span class="toast-message">{{ toast.message }}</span>
              <button type="button" class="toast-close" aria-label="Dismiss" (click)="dismiss(toast.id)">
                <app-icon name="close" [size]="14" />
              </button>
            </div>
          }
        }
      </div>
    </div>
  `,
  styles: `
    .toast-region {
      position: fixed;
      right: 16px;
      bottom: 16px;
      z-index: 1100;
      display: flex;
      flex-direction: column;
      gap: 8px;
      width: min(380px, calc(100vw - 32px));
      pointer-events: none;
    }
    .toast-stack {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .toast {
      display: flex;
      align-items: flex-start;
      gap: 8px;
      padding: 10px 10px 10px 12px;
      border: 1px solid var(--ws-border);
      border-radius: var(--ws-radius);
      background: var(--ws-canvas);
      box-shadow: var(--ws-shadow-popover);
      font-size: var(--ws-text-sm);
      pointer-events: auto;
    }
    .toast app-icon {
      margin-top: 2px;
    }
    .toast--success app-icon:first-child {
      color: var(--ws-success);
    }
    .toast--error app-icon:first-child {
      color: var(--ws-error);
    }
    .toast--info app-icon:first-child {
      color: var(--ws-accent);
    }
    .toast-message {
      flex: 1;
      min-width: 0;
      word-break: break-word;
    }
    .toast-close {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 22px;
      height: 22px;
      border: 0;
      border-radius: 4px;
      background: transparent;
      color: var(--ws-text-secondary);
      cursor: pointer;
    }
    .toast-close:hover {
      background: var(--ws-hover);
      color: var(--ws-text);
    }
  `,
})
export class ToastHostComponent {
  private readonly toastService = inject(ToastService);

  protected readonly toasts = this.toastService.toasts;

  protected dismiss(id: number): void {
    this.toastService.dismiss(id);
  }
}
