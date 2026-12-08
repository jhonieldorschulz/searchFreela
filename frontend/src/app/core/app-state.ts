import { Injectable, computed, inject, signal } from '@angular/core';
import { ApiService } from './api.service';
import { AttackBoard, Stats } from '../domain/types';

/**
 * Estado global: estatísticas, coleta em andamento (com polling) e o item aberto no painel lateral.
 * Substitui a lógica que estava duplicada em cada página.
 */
@Injectable({ providedIn: 'root' })
export class AppState {
  private readonly api = inject(ApiService);
  private poll?: ReturnType<typeof setInterval>;
  private boardPoll?: ReturnType<typeof setInterval>;

  readonly stats = signal<Stats | null>(null);
  readonly apiDown = signal(false);
  readonly openItemId = signal<string | null>(null);
  /** Incrementa quando dados mudam (coleta terminou, proposta enviada…) para as páginas recarregarem. */
  readonly version = signal(0);

  /** Esteira de ataques: atualizada a cada 3 s enquanto houver job na fila ou rodando. */
  readonly board = signal<AttackBoard | null>(null);
  readonly attacksActive = computed(() => (this.board()?.running ?? 0) + (this.board()?.queued ?? 0));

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

  /** Lê a esteira; liga o polling enquanto houver trabalho e avisa as páginas quando algo termina. */
  watchAttacks() {
    this.api.board().subscribe({
      next: (b) => {
        const prev = this.board();
        this.board.set(b);
        const active = b.running + b.queued;
        const finishedNow = prev && b.jobs.some((j) => !['fila', 'rodando'].includes(j.status) &&
          prev.jobs.find((p) => p.id === j.id && ['fila', 'rodando'].includes(p.status)));
        if (finishedNow) this.bump();
        if (active) this.boardPoll ??= setInterval(() => this.watchAttacks(), 3000);
        else if (this.boardPoll) {
          clearInterval(this.boardPoll);
          this.boardPoll = undefined;
        }
      },
      error: () => undefined,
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
