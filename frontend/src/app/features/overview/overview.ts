import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { forkJoin } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { Item, ItemKind, KIND_ROUTE, KIND_TITLE, Stats, effectiveScore } from '../../domain/types';
import { daysLeft, relative, shortDate } from '../../shared/format';

const TOP = 6;

@Component({
  selector: 'sf-overview',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl font-bold tracking-tight">Visão geral</h1>
        <p class="mt-1 text-sm text-sf-muted">
          @if (stats()?.lastRun; as r) {
            Última coleta {{ rel(r.finishedAt) }} · {{ r.newTotal }} novos
            @if (failed() > 0) { · <a routerLink="/fontes" class="text-amber-300 hover:underline">{{ failed() }} fonte(s) com erro</a> }
          } @else { Nenhuma coleta registrada ainda. }
        </p>
      </div>
      <button type="button" class="btn btn-primary" [disabled]="collecting() || stats()?.running" (click)="collectNow()">
        {{ collecting() || stats()?.running ? 'Coletando…' : 'Coletar agora' }}
      </button>
    </section>

    <div class="mt-6 grid gap-4 lg:grid-cols-3">
      @for (k of kinds; track k) {
        <section class="card flex flex-col">
          <header class="flex items-baseline justify-between gap-2 border-b border-sf-border px-4 py-3">
            <h2 class="font-semibold" [class]="color[k]">{{ title[k] }}</h2>
            <span class="text-xs text-sf-muted">
              {{ stat(k)?.total ?? 0 }} no total · {{ stat(k)?.novos24h ?? 0 }} novos em 24h
            </span>
          </header>
          <ul class="flex-1 divide-y divide-sf-border/60">
            @for (it of top()[k]; track it.id) {
              <li class="flex gap-3 px-4 py-3">
                <span class="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-md text-xs font-bold tabular-nums"
                      [class]="scoreClass(it)">{{ score(it) }}</span>
                <div class="min-w-0">
                  <a [href]="it.url" target="_blank" rel="noopener"
                     class="line-clamp-2 text-sm font-medium leading-snug hover:text-sf-accent hover:underline">{{ it.title }}</a>
                  <div class="mt-0.5 truncate text-xs text-sf-muted">
                    {{ it.sourceName }}@if (it.company && it.company !== it.sourceName) { · {{ it.company }} }
                    @if (it.budget) { · {{ it.budget }} }
                    @if (k === 'edital' && it.deadline) { · prazo {{ date(it.deadline) }}@if (left(it) !== null && left(it)! >= 0) { ({{ left(it) }}d) } }
                    @if (k !== 'edital' && it.contract) { · {{ it.contract }} }
                  </div>
                </div>
              </li>
            } @empty {
              <li class="px-4 py-8 text-center text-sm text-sf-muted">{{ loading() ? 'Carregando…' : 'Nada por aqui ainda.' }}</li>
            }
          </ul>
          <a [routerLink]="route[k]" class="border-t border-sf-border px-4 py-2.5 text-sm text-sf-accent hover:bg-sf-raised">
            Ver todos ({{ stat(k)?.compativeis ?? 0 }} compatíveis) →
          </a>
        </section>
      }
    </div>
  `,
})
export class Overview implements OnInit {
  private readonly api = inject(ApiService);

  protected readonly kinds: ItemKind[] = ['vaga', 'freela', 'edital'];
  protected readonly title = KIND_TITLE;
  protected readonly route = KIND_ROUTE;
  protected readonly color: Record<ItemKind, string> = { freela: 'text-sf-freela', vaga: 'text-sf-vaga', edital: 'text-sf-edital' };

  protected readonly stats = signal<Stats | null>(null);
  protected readonly top = signal<Record<ItemKind, Item[]>>({ vaga: [], freela: [], edital: [] });
  protected readonly loading = signal(true);
  protected readonly collecting = signal(false);
  protected readonly failed = computed(() => this.stats()?.lastRun?.sources.filter((s) => !s.ok).length ?? 0);

  protected rel = relative;
  protected date = shortDate;
  protected score = effectiveScore;
  protected left = (i: Item) => daysLeft(i.deadline);

  ngOnInit() {
    this.load();
  }

  protected stat(k: ItemKind) {
    return this.stats()?.byKind.find((x) => x.kind === k);
  }

  protected scoreClass(i: Item) {
    const s = effectiveScore(i);
    return s >= 70 ? 'bg-sf-accent/20 text-sf-accent' : s >= 45 ? 'bg-amber-400/15 text-amber-300' : 'bg-sf-raised text-sf-muted';
  }

  private load() {
    this.api.stats().subscribe({ next: (s) => this.stats.set(s), error: () => undefined });
    const q = (kind: ItemKind) => this.api.items({ kind, status: 'ativos', sort: 'score', pageSize: TOP });
    forkJoin({ vaga: q('vaga'), freela: q('freela'), edital: q('edital') }).subscribe({
      next: (r) => {
        this.top.set({ vaga: r.vaga.items, freela: r.freela.items, edital: r.edital.items });
        this.loading.set(false);
      },
      error: () => this.loading.set(false),
    });
  }

  collectNow() {
    this.collecting.set(true);
    this.api.collect().subscribe({
      next: () => {
        this.collecting.set(false);
        this.load();
      },
      error: () => this.collecting.set(false),
    });
  }
}
