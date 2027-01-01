import { ChangeDetectionStrategy, Component, inject, Injectable } from '@angular/core';
import { Dialog, DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { map, Observable } from 'rxjs';

export interface ConfirmDialogData {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  destructive?: boolean;
}

@Component({
  selector: 'app-confirm-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="dialog" data-testid="confirm-dialog">
      <div class="dialog-header">
        <h2 class="dialog-title" id="confirm-dialog-title">{{ data.title }}</h2>
      </div>
      <p class="dialog-body" id="confirm-dialog-message">{{ data.message }}</p>
      <div class="dialog-footer">
        <button type="button" class="btn btn-secondary" (click)="close(false)">
          {{ data.cancelLabel ?? 'Cancel' }}
        </button>
        <button
          type="button"
          class="btn"
          [class.btn-danger]="data.destructive"
          [class.btn-primary]="!data.destructive"
          data-testid="confirm-button"
          (click)="close(true)"
        >
          {{ data.confirmLabel }}
        </button>
      </div>
    </div>
  `,
})
export class ConfirmDialogComponent {
  protected readonly data = inject<ConfirmDialogData>(DIALOG_DATA);
  private readonly dialogRef = inject<DialogRef<boolean>>(DialogRef);

  protected close(result: boolean): void {
    this.dialogRef.close(result);
  }
}

@Injectable({ providedIn: 'root' })
export class ConfirmService {
  private readonly dialog = inject(Dialog);

  /** Emits once: true when confirmed, false when cancelled or dismissed. */
  confirm(data: ConfirmDialogData): Observable<boolean> {
    const ref = this.dialog.open<boolean, ConfirmDialogData>(ConfirmDialogComponent, {
      data,
      role: data.destructive ? 'alertdialog' : 'dialog',
      ariaLabelledBy: 'confirm-dialog-title',
      ariaDescribedBy: 'confirm-dialog-message',
      backdropClass: 'ws-dialog-backdrop',
      panelClass: 'ws-dialog-panel',
      // Cancel gets initial focus so Enter never confirms a destructive action by accident.
      autoFocus: 'first-tabbable',
      restoreFocus: true,
    });

    return ref.closed.pipe(map((result) => result === true));
  }
}
