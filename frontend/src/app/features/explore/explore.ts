import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, effect, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { debounceTime } from 'rxjs';
import { ApiService, errMsg } from '../../core/api.service';
import { AppState } from '../../core/app-state';
import { CLASS_A, CLASS_B } from '../../domain/kinds';
import { Item, ItemKind, SourceInfo } from '../../domain/types';
import { ItemRow } from '../../shared/item-row';

const PAGE = 40;

/** Busca em tudo que o radar coletou: freelas, vagas remotas e editais, com filtros. */
@Component({
  selector: 'sf-explore',
  imports: [ReactiveFormsModule, ItemRow],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section>
      <h1 class="text-2xl font-bold tracking-tight">Explorar</h1>
      <p class="mt-1 text-sm text-sf-muted">Tudo que o radar coletou. Clique numa linha para ver o dossiê.</p>
    </section>

    <form [formGroup]="filters" class="mt-5 grid grid-cols-2 gap-2 md:grid-cols-[1fr_auto_auto_auto_auto_auto]">
      <input formControlName="q" class="input col-span-2 md:col-span-1" placeholder="Buscar por título, cliente, tecnologia…" />
      <select formControlName="kind" class="input">
        <option value="freela">Freelas</option>
        <option value="vaga">Vagas remotas</option>
        <option value="edital">Editais</option>
        <option value="">Todos os tipos</option>
      </select>
      <select formControlName="source" class="input">
        <option value="">Todas as fontes</option>
        @for (s of visibleSources(); track s.id) { <option [value]="s.id">{{ s.name }}</option> }
      </select>
      <select formControlName="status" class="input">
        <option value="ativos">Ativos</option>
        <option value="">Todos</option>
        <option value="novo">Triagem</option>
        <option value="interessa">Preparando</option>
        <option value="candidatado">Enviada</option>
        <option value="conversa">Em conversa</option>
        <option value="ganho">Ganho</option>
        <option value="perdido">Perdido</option>
        <option value="descartado">Descartados</option>
      </select>
      <select formControlName="minScore" class="input">
        <option [ngValue]="0">Qualquer classe</option>
        <option [ngValue]="classB">Classe A e B</option>
        <option [ngValue]="classA">Só classe A</option>
      </select>
      <select formControlName="sort" class="input">
        <option value="score">Mais compatíveis</option>
        <option value="recent">Mais recentes</option>
        <option value="deadline">Prazo mais próximo</option>
      </select>
    </form>

    @if (error()) { <div class="mt-4 rounded-lg border border-red-400/30 bg-red-400/10 p-3 text-sm text-red-300">{{ error() }}</div> }

    <section class="mt-4">
      <p class="mb-2 text-xs text-sf-muted">{{ total() }} resultado(s)</p>
      <div class="space-y-1">
        @for (it of items(); track it.id) {
          <sf-item-row [item]="it" [showStatus]="true" [actions]="it.status === 'novo'"
                       (open)="state.open(it.id)" (attack)="attack(it)" (discard)="discard(it)" />
        } @empty {
          @if (!loading()) { <div class="card p-10 text-center text-sm text-sf-muted">Nada encontrado com esses filtros.</div> }
        }
      </div>
      @if (loading()) { <div class="py-6 text-center text-sm text-sf-muted">Carregando…</div> }
      @if (!loading() && items().length < total()) {
        <div class="mt-3 flex justify-center"><button type="button" class="btn" (click)="loadMore()">Carregar mais</button></div>
      }
    </section>
  `,
})
export class Explore implements OnInit {
  protected readonly state = inject(AppState);
  private readonly api = inject(ApiService);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly classA = CLASS_A;
  protected readonly classB = CLASS_B;

  private readonly qp = inject(ActivatedRoute).snapshot.queryParamMap;
  protected readonly filters = inject(FormBuilder).nonNullable.group({
    q: this.qp.get('q') ?? '',
    kind: ((this.qp.get('kind') as ItemKind) ?? 'freela') as ItemKind | '',
    source: '',
    status: 'ativos',
    minScore: 0,
    sort: 'score' as 'score' | 'recent' | 'deadline',
  });

  protected readonly items = signal<Item[]>([]);
  protected readonly total = signal(0);
  protected readonly page = signal(1);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly sources = signal<SourceInfo[]>([]);
  private readonly kind = signal<ItemKind | ''>(this.filters.getRawValue().kind);
  protected readonly visibleSources = computed(() => this.sources().filter((s) => !this.kind() || s.kind === this.kind()));

  constructor() {
    effect(() => {
      this.state.version();
      this.reload();
    });
  }

  ngOnInit() {
    this.filters.valueChanges.pipe(debounceTime(300), takeUntilDestroyed(this.destroyRef)).subscribe((v) => {
      this.kind.set(v.kind ?? '');
      this.reload();
    });
    this.api.sources().subscribe((s) => this.sources.set(s));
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
    this.api.items({ ...this.filters.getRawValue(), page, pageSize: PAGE }).subscribe({
      next: (r) => {
        this.items.set(append ? [...this.items(), ...r.items] : r.items);
        this.total.set(r.total);
        this.loading.set(false);
      },
      error: (e) => {
        this.error.set(errMsg(e));
        this.loading.set(false);
      },
    });
  }

  protected attack(it: Item) {
    this.api.attack(it.id).subscribe({
      next: () => {
        this.state.watchAttacks();
        this.state.open(it.id);
      },
      error: (e) => this.error.set(errMsg(e)),
    });
  }

  protected discard(it: Item) {
    this.items.update((l) => l.map((x) => (x.id === it.id ? { ...x, status: 'descartado' } : x)));
    this.api.update(it.id, { status: 'descartado' }).subscribe({ next: () => this.state.refresh(), error: () => this.reload() });
  }
}
