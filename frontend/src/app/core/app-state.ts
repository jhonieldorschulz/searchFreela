import { Injectable, computed, inject, signal } from '@angular/core';
import { ApiService } from './api.service';
import { Stats } from '../domain/types';

/**
 * Estado global: estatísticas, coleta em andamento (com polling) e o item aberto no painel lateral.
 * Substitui a lógica que estava duplicada em cada página.
 */
@Injectable({ providedIn: 'root' })
export class AppState {
  private readonly api = inject(ApiService);
  private poll?: ReturnType<typeof setInterval>;

  readonly stats = signal<Stats | null>(null);
  readonly apiDown = signal(false);
  readonly openItemId = signal<string | null>(null);
  /** Incrementa quando dados mudam (coleta terminou, proposta enviada…) para as páginas recarregarem. */
  readonly version = signal(0);

  readonly running = computed(() => !!this.stats()?.running);
  readonly llmEnabled = computed(() => !!this.stats()?.llmEnabled);

  refresh() {
    this.api.stats().subscribe({
      next: (s) => {
        const wasRunning = this.running();
        this.stats.set(s);
        this.apiDown.set(false);
        if (s.running) this.startPolling();
        else if (wasRunning) {
          this.stopPolling();
          this.bump();
        }
      },
      error: () => this.apiDown.set(true),
    });
  }

  collect() {
    this.api.collect().subscribe({
      next: () => {
        this.stats.update((s) => (s ? { ...s, running: true } : s));
        this.startPolling();
      },
      error: () => this.apiDown.set(true),
    });
  }

  bump() {
    this.version.update((v) => v + 1);
    this.refresh();
  }

  open(id: string | null) {
    this.openItemId.set(id);
  }

  private startPolling() {
    this.poll ??= setInterval(() => this.refresh(), 3000);
  }

  private stopPolling() {
    if (this.poll) clearInterval(this.poll);
    this.poll = undefined;
  }
}
