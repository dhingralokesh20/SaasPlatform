import { ChangeDetectionStrategy, Component, input } from '@angular/core';

@Component({
  selector: 'app-logo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg
      class="logo-mark"
      [attr.width]="size()"
      [attr.height]="size()"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      <rect width="24" height="24" rx="6" fill="#5B5BD6" />
      <circle cx="12" cy="12" r="5.5" fill="none" stroke="#fff" stroke-width="2" />
      <circle cx="12" cy="12" r="1.75" fill="#fff" />
    </svg>
    @if (showName()) {
      <span class="logo-name">WorkSphere</span>
    }
  `,
  styles: `
    :host {
      display: inline-flex;
      align-items: center;
      gap: 8px;
    }
    .logo-mark {
      flex-shrink: 0;
    }
    .logo-name {
      font-size: 15px;
      font-weight: 600;
      letter-spacing: -0.01em;
      color: var(--ws-text);
    }
  `,
})
export class LogoComponent {
  readonly size = input(24);
  readonly showName = input(true);
}
