import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, input, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { debounceTime } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { Item, ItemFilters, ItemKind, ItemStatus, KIND_HINT, KIND_TITLE, SourceInfo, Stats } from '../../domain/types';
import { ItemCard } from './item-card';

const PAGE = 30;

@Component({
  selector: 'sf-dashboard',
  imports: [ReactiveFormsModule, ItemCard],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl font-bold tracking-tight" [class]="kindColor[kind()]">{{ kindTitle[kind()] }}</h1>
        <p class="mt-1 text-sm text-sf-muted">{{ kindHint[kind()] }}</p>
      </div>
      <button type="button" class="btn btn-primary" [disabled]="collecting() || stats()?.running" (click)="collectNow()">
        {{ collecting() || stats()?.running ? 'Coletando…' : 'Coletar agora' }}
      </button>
    </section>

    <section class="mt-5 grid grid-cols-2 gap-3 md:grid-cols-4">
      @for (k of kpis(); track k.label) {
        <div class="card p-4">
          <div class="text-xs text-sf-muted">{{ k.label }}</div>
          <div class="mt-1 text-2xl font-bold tabular-nums">{{ k.value }}</div>
        </div>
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

  protected readonly kindTitle = KIND_TITLE;
  protected readonly kindHint = KIND_HINT;
  protected readonly kindColor: Record<ItemKind, string> = { freela: 'text-sf-freela', vaga: 'text-sf-vaga', edital: 'text-sf-edital' };

  protected readonly filters = this.fb.nonNullable.group({
    q: '',
    source: '',
    status: 'ativos' as ItemStatus | 'ativos' | '',
    minScore: 0,
    sort: 'score' as 'score' | 'recent' | 'deadline',
  });

  readonly kind = input<ItemKind>('vaga');
  protected readonly items = signal<Item[]>([]);
  protected readonly total = signal(0);
  protected readonly page = signal(1);
  protected readonly loading = signal(false);
  protected readonly collecting = signal(false);
  protected readonly evaluatingId = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly stats = signal<Stats | null>(null);
  protected readonly sources = signal<SourceInfo[]>([]);

  protected readonly kpis = computed(() => {
    const k = this.stats()?.byKind.find((x) => x.kind === this.kind());
    return [
      { label: 'Total', value: k?.total ?? 0 },
      { label: 'Novos em 24h', value: k?.novos24h ?? 0 },
      { label: 'Compatíveis (nota ≥ 50)', value: k?.compativeis ?? 0 },
      { label: 'Interessa / candidatado', value: (k?.interessa ?? 0) + (k?.candidatado ?? 0) },
    ];
  });
  protected readonly visibleSources = computed(() => this.sources().filter((s) => s.kind === this.kind()));


  ngOnInit() {
    this.filters.valueChanges.pipe(debounceTime(300), takeUntilDestroyed(this.destroyRef)).subscribe(() => this.reload());
    this.api.sources().subscribe((s) => this.sources.set(s));
    this.refreshStats();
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
