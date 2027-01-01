import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

// Varied bar widths read as text rather than a solid block.
const WIDTHS = ['72%', '48%', '60%', '38%', '54%', '66%'];

/**
 * Placeholder rows for a table that is waiting for its first response.
 * Announced once as a status; the bars themselves are decorative.
 */
@Component({
  selector: 'app-table-skeleton',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="table-wrapper" role="status" [attr.aria-label]="label()" aria-busy="true">
      <span class="visually-hidden">{{ label() }}</span>
      <table class="table" aria-hidden="true">
        <thead>
          <tr>
            @for (column of columnList(); track column) {
              <th><span class="skeleton skeleton--header"></span></th>
            }
          </tr>
        </thead>
        <tbody>
          @for (row of rowList(); track row) {
            <tr>
              @for (column of columnList(); track column) {
                <td>
                  <span class="skeleton skeleton--pulse" [style.width]="width(row, column)"></span>
                </td>
              }
            </tr>
          }
        </tbody>
      </table>
    </div>
  `,
  styles: `
    .skeleton--header {
      width: 56px;
      height: 10px;
      background: var(--ws-border);
    }
    td .skeleton {
      height: 12px;
    }
  `,
})
export class TableSkeletonComponent {
  readonly rows = input(4);
  readonly columns = input(4);
  readonly label = input('Loading…');

  protected readonly rowList = computed(() => Array.from({ length: this.rows() }, (_, i) => i));
  protected readonly columnList = computed(() =>
    Array.from({ length: this.columns() }, (_, i) => i),
  );

  protected width(row: number, column: number): string {
    return WIDTHS[(row + column * 2) % WIDTHS.length];
  }
}

/**
 * Content-area placeholder while the workspace itself is being resolved
 * (first load). The shell keeps the sidebar and header in place around it.
 */
@Component({
  selector: 'app-page-skeleton',
  imports: [TableSkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page" data-testid="page-skeleton">
      <div class="page-skeleton-header" aria-hidden="true">
        <span class="skeleton skeleton--pulse page-skeleton-title"></span>
        <span class="skeleton skeleton--pulse page-skeleton-subtitle"></span>
      </div>
      <app-table-skeleton [label]="label()" />
    </div>
  `,
  styles: `
    .page-skeleton-header {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .page-skeleton-title {
      width: 220px;
      max-width: 60%;
      height: 24px;
    }
    .page-skeleton-subtitle {
      width: 320px;
      max-width: 80%;
      height: 12px;
    }
  `,
})
export class PageSkeletonComponent {
  readonly label = input('Loading workspace…');
}
