import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';

import { LogoComponent } from './logo.component';

/**
 * Centered layout shared by every signed-out screen (and onboarding):
 * brand on top, a single bordered panel, optional footer below it.
 */
@Component({
  selector: 'app-auth-layout',
  imports: [LogoComponent, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="auth-shell">
      <div class="auth-column">
        <a class="auth-brand" routerLink="/" aria-label="WorkSphere home">
          <app-logo [size]="28" />
        </a>
        <div class="auth-panel">
          <ng-content />
        </div>
        <div class="auth-footer">
          <ng-content select="[authFooter]" />
        </div>
      </div>
    </main>
  `,
  styles: `
    .auth-shell {
      min-height: 100vh;
      display: flex;
      justify-content: center;
      align-items: flex-start;
      padding: 12vh 16px 48px;
      background: var(--ws-sidebar);
    }
    .auth-column {
      width: 100%;
      max-width: 400px;
      display: flex;
      flex-direction: column;
      gap: 24px;
    }
    .auth-brand {
      align-self: center;
      border-radius: var(--ws-radius-sm);
    }
    .auth-brand:hover {
      text-decoration: none;
    }
    .auth-panel {
      padding: 28px 24px;
      border: 1px solid var(--ws-border);
      border-radius: var(--ws-radius);
      background: var(--ws-canvas);
    }
    .auth-footer {
      text-align: center;
      font-size: var(--ws-text-sm);
      color: var(--ws-text-secondary);
    }
    .auth-footer:empty {
      display: none;
    }
    @media (max-width: 480px) {
      .auth-shell {
        padding-top: 32px;
      }
      .auth-panel {
        padding: 24px 16px;
      }
    }
  `,
})
export class AuthLayoutComponent {}
