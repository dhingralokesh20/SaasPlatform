import { Injectable, signal } from '@angular/core';

export type ToastTone = 'success' | 'error' | 'info';

export interface Toast {
  id: number;
  tone: ToastTone;
  message: string;
}

const DEFAULT_DURATION_MS = 5000;
const MAX_VISIBLE = 3;

@Injectable({ providedIn: 'root' })
export class ToastService {
  private readonly toastsSignal = signal<Toast[]>([]);
  readonly toasts = this.toastsSignal.asReadonly();

  private nextId = 1;
  private readonly timers = new Map<number, ReturnType<typeof setTimeout>>();

  success(message: string): void {
    this.show('success', message);
  }

  error(message: string): void {
    // Errors stay a little longer so they can be read.
    this.show('error', message, DEFAULT_DURATION_MS * 1.6);
  }

  info(message: string): void {
    this.show('info', message);
  }

  dismiss(id: number): void {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    this.toastsSignal.update((toasts) => toasts.filter((toast) => toast.id !== id));
  }

  clear(): void {
    this.timers.forEach((timer) => clearTimeout(timer));
    this.timers.clear();
    this.toastsSignal.set([]);
  }

  private show(tone: ToastTone, message: string, duration = DEFAULT_DURATION_MS): void {
    const id = this.nextId++;

    this.toastsSignal.update((toasts) => {
      const next = [...toasts, { id, tone, message }];
      next.slice(0, Math.max(0, next.length - MAX_VISIBLE)).forEach((old) => {
        clearTimeout(this.timers.get(old.id));
        this.timers.delete(old.id);
      });
      return next.slice(-MAX_VISIBLE);
    });

    this.timers.set(
      id,
      setTimeout(() => this.dismiss(id), duration),
    );
  }
}
