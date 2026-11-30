import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { debounceTime } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { Item, ItemFilters, ItemKind, ItemStatus, KIND_LABEL, SourceInfo, Stats } from '../../domain/types';
import { relative } from '../../shared/format';
import { ItemCard } from './item-card';

const PAGE = 30;

@Component({
  selector: 'sf-dashboard',
  imports: [ReactiveFormsModule, ItemCard],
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

    <!-- KPIs / abas por tipo -->
    <section class="mt-5 grid grid-cols-2 gap-3 md:grid-cols-4">
      <button type="button" (click)="setKind('')" class="card p-4 text-left transition hover:border-sf-muted"
              [class.!border-sf-accent]="kind() === ''">
        <div class="text-xs text-sf-muted">Tudo</div>
        <div class="mt-1 text-2xl font-bold tabular-nums">{{ totals().total }}</div>
        <div class="mt-1 text-xs text-sf-muted">{{ totals().novos24h }} novos em 24h · {{ totals().compativeis }} compatíveis</div>
      </button>
      @for (k of kinds; track k) {
        <button type="button" (click)="setKind(k)" class="card p-4 text-left transition hover:border-sf-muted"
                [class.!border-sf-accent]="kind() === k">
          <div class="text-xs" [class]="kindColor[k]">{{ kindLabel[k] }}</div>
          <div class="mt-1 text-2xl font-bold tabular-nums">{{ byKind()[k]?.total ?? 0 }}</div>
          <div class="mt-1 text-xs text-sf-muted">
            {{ byKind()[k]?.novos24h ?? 0 }} novos em 24h · {{ byKind()[k]?.compativeis ?? 0 }} compatíveis
          </div>
        </button>
      }
    </section>

    <!-- Filtros -->
    <form [formGroup]="filters" class="mt-5 grid grid-cols-2 gap-2 md:grid-cols-[1fr_auto_auto_auto_auto]">
      <input formControlName="q" class="input col-span-2 md:col-span-1" placeholder="Buscar por título, empresa, tecnologia…" />
      <select formControlName="source" class="input">
        <option value="">Todas as fontes</option>
        @for (s of visibleSources(); track s.id) { <option [value]="s.id">{{ s.name }}</option> }
      </select>
      <select formControlName="status" class="input">
        <option value="ativos">Ativos (sem descartados)</option>
        <option value="">Todos os status</option>
        <option value="novo">Novos</option>
        <option value="interessa">Interessa</option>
        <option value="candidatado">Candidatado</option>
        <option value="descartado">Descartados</option>
      </select>
      <select formControlName="minScore" class="input">
        <option [ngValue]="0">Qualquer nota</option>
        <option [ngValue]="30">Nota ≥ 30</option>
        <option [ngValue]="50">Nota ≥ 50</option>
        <option [ngValue]="70">Nota ≥ 70</option>
      </select>
      <select formControlName="sort" class="input">
        <option value="score">Mais compatíveis</option>
        <option value="recent">Mais recentes</option>
        <option value="deadline">Prazo mais próximo</option>
      </select>
    </form>

    @if (error()) {
      <div class="mt-4 rounded-lg border border-red-400/30 bg-red-400/10 p-3 text-sm text-red-300">{{ error() }}</div>
    }

    <section class="mt-4 space-y-3">
      <p class="text-xs text-sf-muted">{{ total() }} resultado(s)</p>
      @for (it of items(); track it.id) {
        <sf-item-card [item]="it" [llmEnabled]="!!stats()?.llmEnabled" [evaluating]="evaluatingId() === it.id"
                      (statusChange)="setStatus(it, $event)" (evaluate)="evaluate(it)" />
      } @empty {
        @if (!loading()) {
          <div class="card p-10 text-center text-sm text-sf-muted">
            Nada por aqui ainda. Clique em <b>Coletar agora</b> ou ajuste os filtros.
          </div>
        }
      }
      @if (loading()) { <div class="py-6 text-center text-sm text-sf-muted">Carregando…</div> }
      @if (!loading() && items().length < total()) {
        <div class="flex justify-center"><button type="button" class="btn" (click)="loadMore()">Carregar mais</button></div>
      }
    </section>
  `,
})
export class Dashboard implements OnInit {
  private readonly api = inject(ApiService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(FormBuilder);

  protected readonly kinds: ItemKind[] = ['freela', 'vaga', 'edital'];
  protected readonly kindLabel = KIND_LABEL;
  protected readonly kindColor: Record<ItemKind, string> = { freela: 'text-sf-freela', vaga: 'text-sf-vaga', edital: 'text-sf-edital' };

  protected readonly filters = this.fb.nonNullable.group({
    q: '',
    source: '',
    status: 'ativos' as ItemStatus | 'ativos' | '',
    minScore: 0,
    sort: 'score' as 'score' | 'recent' | 'deadline',
  });

  protected readonly kind = signal<ItemKind | ''>('');
  protected readonly items = signal<Item[]>([]);
  protected readonly total = signal(0);
  protected readonly page = signal(1);
  protected readonly loading = signal(false);
  protected readonly collecting = signal(false);
  protected readonly evaluatingId = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly stats = signal<Stats | null>(null);
  protected readonly sources = signal<SourceInfo[]>([]);

  protected readonly byKind = computed(() => Object.fromEntries((this.stats()?.byKind ?? []).map((k) => [k.kind, k])) as Record<string, Stats['byKind'][number]>);
  protected readonly totals = computed(() =>
    (this.stats()?.byKind ?? []).reduce(
      (a, k) => ({ total: a.total + k.total, novos24h: a.novos24h + k.novos24h, compativeis: a.compativeis + k.compativeis }),
      { total: 0, novos24h: 0, compativeis: 0 },
    ),
  );
  protected readonly visibleSources = computed(() => this.sources().filter((s) => !this.kind() || s.kind === this.kind()));
  protected readonly failed = computed(() => this.stats()?.lastRun?.sources.filter((s) => !s.ok).length ?? 0);

  protected rel = relative;

  ngOnInit() {
    this.filters.valueChanges.pipe(debounceTime(300), takeUntilDestroyed(this.destroyRef)).subscribe(() => this.reload());
    this.api.sources().subscribe((s) => this.sources.set(s));
    this.refreshStats();
    this.reload();
  }

  setKind(k: ItemKind | '') {
    this.kind.set(k);
    const src = this.filters.controls.source.value;
    if (src && k && this.sources().find((s) => s.id === src)?.kind !== k) this.filters.controls.source.setValue('', { emitEvent: false });
    this.reload();
  }

  private query(page: number): ItemFilters {
    return { ...this.filters.getRawValue(), kind: this.kind(), page, pageSize: PAGE };
  }

  reload() {
    this.page.set(1);
    this.fetch(1, false);
  }

  loadMore() {
    this.page.update((p) => p + 1);
    this.fetch(this.page(), true);
  }

  private fetch(page: number, append: boolean) {
    this.loading.set(true);
    this.error.set(null);
    this.api.items(this.query(page)).subscribe({
      next: (r) => {
        this.items.set(append ? [...this.items(), ...r.items] : r.items);
        this.total.set(r.total);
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
        this.api.sources().subscribe((s) => this.sources.set(s));
        this.reload();
      },
      error: () => {
        this.collecting.set(false);
        this.error.set('A coleta falhou. Veja o terminal do backend.');
      },
    });
  }

  setStatus(it: Item, status: ItemStatus) {
    const prev = it.status;
    this.patchLocal(it.id, { status });
    this.api.update(it.id, { status }).subscribe({
      next: () => this.refreshStats(),
      error: () => this.patchLocal(it.id, { status: prev }),
    });
  }

  evaluate(it: Item) {
    this.evaluatingId.set(it.id);
    this.api.evaluate(it.id).subscribe({
      next: (u) => {
        this.patchLocal(it.id, u);
        this.evaluatingId.set(null);
      },
      error: (e) => {
        this.error.set(e?.error?.message ?? 'Falha na avaliação por IA.');
        this.evaluatingId.set(null);
      },
    });
  }

  private patchLocal(id: string, patch: Partial<Item>) {
    this.items.update((list) => list.map((i) => (i.id === id ? { ...i, ...patch } : i)));
  }
}
