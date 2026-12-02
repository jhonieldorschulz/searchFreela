import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { forkJoin } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { Item, ItemKind, ItemStatus, KIND_LABEL, KIND_ROUTE, Stats } from '../../domain/types';
import { relative } from '../../shared/format';
import { ItemCard } from './item-card';

const TOP = 5;

/** Visão geral: uma seção por tipo (vagas remotas, editais, freelas) com as mais compatíveis. */
@Component({
  selector: 'sf-overview',
  imports: [RouterLink, ItemCard],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl font-bold tracking-tight">Oportunidades</h1>
        <p class="mt-1 text-sm text-sf-muted">
          @if (stats()?.lastRun; as r) {
            Última coleta {{ rel(r.finishedAt) }}: {{ r.newTotal }} novas
            @if (failed() > 0) { · <span class="text-amber-300">{{ failed() }} fonte(s) com erro</span> }
          } @else { Nenhuma coleta registrada ainda. }
        </p>
      </div>
      <button type="button" class="btn btn-primary" [disabled]="collecting() || stats()?.running" (click)="collectNow()">
        {{ collecting() || stats()?.running ? 'Coletando…' : 'Coletar agora' }}
      </button>
    </section>

    @if (error()) {
      <div class="mt-4 rounded-lg border border-red-400/30 bg-red-400/10 p-3 text-sm text-red-300">{{ error() }}</div>
    }

    @for (k of kinds; track k) {
      <section class="mt-8">
        <div class="flex flex-wrap items-baseline justify-between gap-2 border-b border-sf-border pb-2">
          <h2 class="text-lg font-semibold" [class]="kindColor[k]">{{ kindLabel[k] }}</h2>
          <div class="flex items-baseline gap-4 text-xs text-sf-muted">
            <span>
              {{ byKind()[k]?.total ?? 0 }} no total · {{ byKind()[k]?.novos24h ?? 0 }} novos em 24h ·
              {{ byKind()[k]?.compativeis ?? 0 }} compatíveis
            </span>
            <a [routerLink]="'/' + kindRoute[k]" class="font-medium text-sf-accent hover:underline">Ver todos →</a>
          </div>
        </div>
        <div class="mt-3 space-y-3">
          @for (it of top()[k]; track it.id) {
            <sf-item-card [item]="it" [llmEnabled]="!!stats()?.llmEnabled" [evaluating]="evaluatingId() === it.id"
                          (statusChange)="setStatus(it, $event)" (evaluate)="evaluate(it)" />
          } @empty {
            <div class="card p-6 text-center text-sm text-sf-muted">
              {{ loading() ? 'Carregando…' : 'Nada por aqui ainda.' }}
            </div>
          }
        </div>
      </section>
    }
  `,
})
export class Overview implements OnInit {
  private readonly api = inject(ApiService);

  protected readonly kinds: ItemKind[] = ['vaga', 'edital', 'freela'];
  protected readonly kindLabel = KIND_LABEL;
  protected readonly kindRoute = KIND_ROUTE;
  protected readonly kindColor: Record<ItemKind, string> = { freela: 'text-sf-freela', vaga: 'text-sf-vaga', edital: 'text-sf-edital' };

  protected readonly stats = signal<Stats | null>(null);
  protected readonly top = signal<Record<ItemKind, Item[]>>({ vaga: [], edital: [], freela: [] });
  protected readonly loading = signal(false);
  protected readonly collecting = signal(false);
  protected readonly evaluatingId = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);

  protected readonly byKind = computed(() => Object.fromEntries((this.stats()?.byKind ?? []).map((k) => [k.kind, k])) as Record<string, Stats['byKind'][number]>);
  protected readonly failed = computed(() => this.stats()?.lastRun?.sources.filter((s) => !s.ok).length ?? 0);

  protected rel = relative;

  ngOnInit() {
    this.refreshStats();
    this.reload();
  }

  reload() {
    this.loading.set(true);
    this.error.set(null);
    const q = (kind: ItemKind) => this.api.items({ kind, status: 'ativos', sort: 'score', page: 1, pageSize: TOP });
    forkJoin({ vaga: q('vaga'), edital: q('edital'), freela: q('freela') }).subscribe({
      next: (r) => {
        this.top.set({ vaga: r.vaga.items, edital: r.edital.items, freela: r.freela.items });
        this.loading.set(false);
      },
      error: () => {
        this.error.set('Não consegui falar com a API. O backend está rodando em http://localhost:3080?');
        this.loading.set(false);
      },
    });
  }

  refreshStats() {
    this.api.stats().subscribe({ next: (s) => this.stats.set(s), error: () => undefined });
  }

  collectNow() {
    this.collecting.set(true);
    this.api.collect().subscribe({
      next: () => {
        this.collecting.set(false);
        this.refreshStats();
        this.reload();
      },
      error: () => {
        this.collecting.set(false);
        this.error.set('A coleta falhou. Veja o log do backend.');
      },
    });
  }

  setStatus(it: Item, status: ItemStatus) {
    const prev = it.status;
    this.patchLocal(it, { status });
    this.api.update(it.id, { status }).subscribe({
      next: () => this.refreshStats(),
      error: () => this.patchLocal(it, { status: prev }),
    });
  }

  evaluate(it: Item) {
    this.evaluatingId.set(it.id);
    this.api.evaluate(it.id).subscribe({
      next: (u) => {
        this.patchLocal(it, u);
        this.evaluatingId.set(null);
      },
      error: (e) => {
        this.error.set(e?.error?.message ?? 'Falha na avaliação por IA.');
        this.evaluatingId.set(null);
      },
    });
  }

  private patchLocal(it: Item, patch: Partial<Item>) {
    this.top.update((t) => ({ ...t, [it.kind]: t[it.kind].map((i) => (i.id === it.id ? { ...i, ...patch } : i)) }));
  }
}
