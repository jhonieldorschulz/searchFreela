import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { ApiService, errMsg } from '../../core/api.service';
import { AppState } from '../../core/app-state';
import { CLASS_STYLE, STATUS_LABEL } from '../../domain/kinds';
import { Funnel, Item, ItemStatus, Retro } from '../../domain/types';
import { relative } from '../../shared/format';

const COLUMNS: ItemStatus[] = ['interessa', 'candidatado', 'conversa', 'ganho', 'perdido'];

/** O funil de vendas: onde cada batalha está e o que os números ensinam. */
@Component({
  selector: 'sf-pipeline',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl font-bold tracking-tight">Pipeline</h1>
        <p class="mt-1 text-sm text-sf-muted">Do job escolhido ao contrato fechado. Registre cada resposta: é assim que o sistema aprende.</p>
      </div>
    </section>

    <!-- Funil 30 dias -->
    @if (funnel(); as f) {
      <section class="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-5">
        @for (s of steps(); track s.label) {
          <div class="card p-3">
            <div class="kpi-label">{{ s.label }}</div>
            <div class="kpi">{{ s.value }}</div>
            @if (s.rate !== null) { <div class="text-xs text-sf-muted">{{ s.rate }}% das enviadas</div> }
          </div>
        }
      </section>
      @if (f.bySource.length || f.byVariant.length) {
        <section class="mt-3 grid gap-3 md:grid-cols-2">
          <div class="card p-3 text-sm">
            <div class="kpi-label mb-1">Por plataforma (30d)</div>
            @for (s of f.bySource; track s.source) {
              <div class="flex justify-between border-t border-sf-border/60 py-1 first:border-0">
                <span>{{ s.source }}</span><span class="tabular-nums text-sf-muted">{{ s.sent }} env · {{ s.replied }} resp · {{ s.won }} ganhos</span>
              </div>
            }
          </div>
          <div class="card p-3 text-sm">
            <div class="kpi-label mb-1">Por variante (A/B)</div>
            @for (v of f.byVariant; track v.variant) {
              <div class="flex justify-between border-t border-sf-border/60 py-1 first:border-0">
                <span>Variante {{ v.variant }}</span><span class="tabular-nums text-sf-muted">{{ v.replied }}/{{ v.sent }} responderam</span>
              </div>
            }
          </div>
        </section>
      }
    }

    @if (error()) { <div class="mt-4 rounded-lg border border-red-400/30 bg-red-400/10 p-3 text-sm text-red-300">{{ error() }}</div> }

    <!-- Kanban -->
    <section class="mt-6 grid gap-3 overflow-x-auto md:grid-cols-5">
      @for (col of columns; track col) {
        <div class="min-w-[200px] rounded-xl border border-sf-border bg-sf-surface/50 p-2">
          <div class="flex items-center justify-between px-1 pb-2 text-xs font-medium text-sf-muted">
            <span>{{ label[col] }}</span><span class="tabular-nums">{{ byStatus()[col]?.length ?? 0 }}</span>
          </div>
          <div class="space-y-1.5">
            @for (it of byStatus()[col] ?? []; track it.id) {
              <button type="button" class="block w-full rounded-lg border border-sf-border bg-sf-bg p-2 text-left hover:border-sf-muted"
                      (click)="state.open(it.id)">
                <div class="flex items-center gap-1.5">
                  <span class="rounded px-1 text-[10px] font-bold" [class]="classStyle[it.classe]">{{ it.classe }}</span>
                  @if (it.hasDraft) { <span class="text-[10px] text-violet-300">✍ pronta</span> }
                  <span class="ml-auto text-[10px] text-sf-muted">{{ it.sourceName }}</span>
                </div>
                <div class="mt-1 line-clamp-2 text-xs font-medium">{{ it.title }}</div>
                <div class="mt-1 text-[10px] text-sf-muted">{{ rel(it.lastSeenAt) }}</div>
              </button>
            } @empty { <p class="px-1 py-3 text-center text-xs text-sf-muted">vazio</p> }
          </div>
        </div>
      }
    </section>

    <!-- Retrospectiva -->
    <section class="mt-8">
      <div class="flex items-center justify-between">
        <h2 class="section-title">Retrospectiva (espiões)</h2>
        <button type="button" class="btn" [disabled]="retroBusy() || !state.llmEnabled()" (click)="runRetro()">
          {{ retroBusy() ? 'Analisando…' : 'Gerar retrospectiva' }}
        </button>
      </div>
      @if (retro(); as r) {
        <div class="card mt-2 p-4 text-sm">
          <p class="text-xs text-sf-muted">Gerada {{ rel(r.at) }}</p>
          <p class="mt-2">{{ r.diagnostico }}</p>
          <div class="mt-3 grid gap-4 md:grid-cols-3">
            <div><div class="kpi-label">Funciona</div><ul class="mt-1 list-inside list-disc">@for (x of r.oQueFunciona; track x) { <li>{{ x }}</li> }</ul></div>
            <div><div class="kpi-label">Não funciona</div><ul class="mt-1 list-inside list-disc">@for (x of r.oQueNaoFunciona; track x) { <li>{{ x }}</li> }</ul></div>
            <div><div class="kpi-label">Ajustes</div><ul class="mt-1 list-inside list-disc">@for (x of r.ajustes; track x) { <li>{{ x }}</li> }</ul></div>
          </div>
          <p class="mt-3"><b>Meta da próxima semana:</b> {{ r.metaProximaSemana }}</p>
        </div>
      } @else {
        <p class="mt-2 text-sm text-sf-muted">Depois de algumas propostas enviadas e respostas registradas, gere a retrospectiva semanal.</p>
      }
    </section>
  `,
})
export class Pipeline {
  protected readonly state = inject(AppState);
  private readonly api = inject(ApiService);

  protected readonly columns = COLUMNS;
  protected readonly label = STATUS_LABEL;
  protected readonly classStyle = CLASS_STYLE;
  protected rel = relative;

  protected readonly items = signal<Item[]>([]);
  protected readonly funnel = signal<Funnel | null>(null);
  protected readonly retro = signal<Retro | null>(null);
  protected readonly retroBusy = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly byStatus = computed(() => {
    const out: Partial<Record<ItemStatus, Item[]>> = {};
    for (const it of this.items()) (out[it.status] ??= []).push(it);
    return out;
  });

  protected readonly steps = computed(() => {
    const f = this.funnel();
    if (!f) return [];
    const pct = (n: number) => (f.sent ? Math.round((n / f.sent) * 100) : null);
    return [
      { label: 'Enviadas (30d)', value: f.sent, rate: null },
      { label: 'Visualizadas', value: f.viewed, rate: pct(f.viewed) },
      { label: 'Respondidas', value: f.replied, rate: pct(f.replied) },
      { label: 'Entrevistas', value: f.interviews, rate: pct(f.interviews) },
      { label: 'Ganhos', value: f.won, rate: pct(f.won) },
    ];
  });

  constructor() {
    effect(() => {
      this.state.version();
      this.load();
    });
  }

  private load() {
    this.api.items({ status: COLUMNS.join(','), sort: 'recent', pageSize: 200 }).subscribe({
      next: (r) => this.items.set(r.items),
      error: (e) => this.error.set(errMsg(e)),
    });
    this.api.funnel().subscribe((f) => {
      this.funnel.set(f);
      this.retro.set(f.retro);
    });
  }

  protected runRetro() {
    this.retroBusy.set(true);
    this.api.retro().subscribe({
      next: (r) => {
        this.retro.set(r);
        this.retroBusy.set(false);
      },
      error: (e) => {
        this.error.set(errMsg(e));
        this.retroBusy.set(false);
      },
    });
  }
}
