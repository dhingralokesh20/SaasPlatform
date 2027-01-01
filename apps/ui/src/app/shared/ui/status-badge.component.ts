import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import { InvitationStatus } from '../../interfaces/invitation.interface';

type Tone = 'success' | 'warning' | 'error' | 'neutral';

const STATUS: Record<InvitationStatus, { label: string; tone: Tone }> = {
  PENDING: { label: 'Pending', tone: 'warning' },
  ACCEPTED: { label: 'Accepted', tone: 'success' },
  EXPIRED: { label: 'Expired', tone: 'neutral' },
  REVOKED: { label: 'Revoked', tone: 'error' },
  DECLINED: { label: 'Declined', tone: 'neutral' },
  INVALID: { label: 'Invalid', tone: 'error' },
};

@Component({
  selector: 'app-status-badge',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<span class="badge" [class]="'badge badge--' + config().tone">{{ config().label }}</span>`,
})
export class StatusBadgeComponent {
  readonly status = input.required<InvitationStatus>();

  // Unknown statuses from a newer backend still render, as neutral text.
  protected readonly config = computed(
    () => STATUS[this.status()] ?? { label: this.status(), tone: 'neutral' as Tone },
  );
}
