import { ChangeDetectionStrategy, Component, OnInit, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiService, errMsg } from '../../core/api.service';
import { AppState } from '../../core/app-state';
import { CLASS_B } from '../../domain/kinds';
import { FollowupDue, Item } from '../../domain/types';
import { ItemRow } from '../../shared/item-row';

/**
 * Cockpit do dia: uma meta, quatro números e três filas de ação.
 * Tudo aqui responde "o que eu faço agora?".
 */
@Component({
  selector: 'sf-today',
  imports: [ItemRow, FormsModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'onKey($event)' },
  template: `
    <section class="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 class="text-2xl font-bold tracking-tight">Hoje</h1>
        <p class="mt-1 text-sm text-sf-muted">Poucas batalhas, só as ganháveis. Revise, envie, acompanhe.</p>
      </div>
      <div class="w-full max-w-xs">
        <div class="flex justify-between text-xs text-sf-muted">
          <span>Meta do dia</span><span class="tabular-nums text-sf-text">{{ sentToday() }} / {{ goal() }} propostas</span>
        </div>
        <div class="mt-1.5 h-2 rounded-full bg-sf-raised">
          <div class="h-2 rounded-full bg-sf-accent transition-all" [style.width.%]="goalPct()"></div>
        </div>
      </div>
    </section>

    <!-- KPIs -->
    <section class="mt-5 grid grid-cols-2 gap-3 md:grid-cols-4">
      <div class="card p-4"><div class="kpi-label">Classe A na fila</div><div class="kpi">{{ classeA() }}</div></div>
      <div class="card p-4"><div class="kpi-label">Propostas para revisar</div><div class="kpi text-violet-300">{{ ready().length }}</div></div>
      <div class="card p-4"><div class="kpi-label">Follow-ups devidos</div><div class="kpi" [class.text-amber-300]="due().length">{{ due().length }}</div></div>
      <div class="card p-4">
        <div class="kpi-label">Taxa de resposta (30d)</div>
        <div class="kpi">{{ replyRate() }}</div>
        <div class="text-xs text-sf-muted">{{ funnel()?.replied ?? 0 }} de {{ funnel()?.sent ?? 0 }} enviadas</div>
      </div>
    </section>

    @if (state.apiDown()) {
      <div class="mt-4 rounded-lg border border-red-400/30 bg-red-400/10 p-3 text-sm text-red-300">A API não respondeu. O backend está rodando?</div>
    }
    @if (msg()) { <div class="mt-4 rounded-lg border border-sf-border bg-sf-surface p-3 text-sm">{{ msg() }}</div> }

    <div class="mt-6 grid gap-6 lg:grid-cols-[1fr_320px]">
      <div class="min-w-0 space-y-6">
        <!-- 1. Prontas -->
        @if (ready().length) {
          <section>
            <h2 class="section-title">✍ Prontas para revisar e enviar</h2>
            <div class="mt-2 space-y-1">
              @for (it of ready(); track it.id) {
                <sf-item-row [item]="it" [actions]="false" (open)="state.open(it.id)" />
              }
            </div>
          </section>
        }

        <!-- 2. Fila de decisão -->
        <section>
          <div class="flex items-baseline justify-between">
            <h2 class="section-title">⚔ Fila de decisão: freelas novos <a routerLink="/esteira" class="ml-2 normal-case tracking-normal text-sf-accent hover:underline">atacar em lote →</a></h2>
            <span class="hidden text-xs text-sf-muted md:block">
              <kbd>J</kbd>/<kbd>K</kbd> navegar · <kbd>Enter</kbd> abrir · <kbd>A</kbd> atacar · <kbd>X</kbd> descartar
            </span>
          </div>
          <div class="mt-2 space-y-1">
            @for (it of queue(); track it.id; let i = $index) {
              <sf-item-row [item]="it" [selected]="i === cursor()" (open)="cursor.set(i); state.open(it.id)"
                           (attack)="attack(it)" (discard)="discard(it)" />
            } @empty {
              <div class="card p-8 text-center text-sm text-sf-muted">
                @if (loading()) { Carregando… } @else {
                  Fila limpa. Nenhum freela novo com nota ≥ {{ minScore }}.
                  <a routerLink="/explorar" class="text-sf-accent hover:underline">Explorar tudo →</a>
                }
              </div>
            }
          </div>
        </section>
      </div>

      <aside class="space-y-6">
        <!-- Colar vaga -->
        <section class="card p-4">
          <h2 class="section-title">Colar vaga</h2>
          <p class="mt-1 text-xs text-sf-muted">Upwork, Fiverr ou qualquer job que o radar não pega: cole o link ou o texto.</p>
          <input class="input mt-2 w-full" placeholder="https://…" [(ngModel)]="importUrl" />
          <textarea class="input mt-2 h-20 w-full" placeholder="…ou cole a descrição do job" [(ngModel)]="importText"></textarea>
          <button type="button" class="btn btn-primary mt-2 w-full justify-center" [disabled]="importing() || (!importUrl().trim() && !importText().trim())"
                  (click)="importJob()">{{ importing() ? 'Importando…' : 'Importar e abrir' }}</button>
        </section>

        <!-- Follow-ups -->
        <section>
          <h2 class="section-title">⏰ Follow-ups devidos</h2>
          <div class="mt-2 space-y-1">
            @for (f of due(); track f.itemId) {
              <button type="button" class="block w-full rounded-lg border border-sf-border px-3 py-2 text-left hover:bg-sf-surface" (click)="state.open(f.itemId)">
                <div class="truncate text-sm">{{ f.title }}</div>
                <div class="text-xs text-sf-muted">{{ f.sourceName }} · {{ f.daysSinceSent }}d sem resposta · {{ f.followups }} follow-up(s)</div>
              </button>
            } @empty { <p class="text-sm text-sf-muted">Nada pendente.</p> }
          </div>
        </section>

        <section class="text-xs text-sf-muted">
          Editais e vagas remotas continuam sendo coletados: veja em <a routerLink="/explorar" class="text-sf-accent hover:underline">Explorar</a>.
        </section>
      </aside>
    </div>
  `,
})
export class Today implements OnInit {
  protected readonly state = inject(AppState);
  private readonly api = inject(ApiService);

  protected readonly minScore = CLASS_B;
  protected readonly queue = signal<Item[]>([]);
  protected readonly ready = signal<Item[]>([]);
  protected readonly due = signal<FollowupDue[]>([]);
  protected readonly cursor = signal(0);
  protected readonly loading = signal(true);
  protected readonly msg = signal('');
  protected readonly importUrl = signal('');
  protected readonly importText = signal('');
  protected readonly importing = signal(false);

  protected readonly funnel = computed(() => this.state.stats()?.funnel ?? null);
  protected readonly sentToday = computed(() => this.funnel()?.sentToday ?? 0);
  protected readonly goal = computed(() => this.state.stats()?.dailyGoal ?? 5);
  protected readonly goalPct = computed(() => Math.min(100, (this.sentToday() / Math.max(1, this.goal())) * 100));
  protected readonly classeA = computed(() => this.state.stats()?.byKind.find((k) => k.kind === 'freela')?.classeANovos ?? 0);
  protected readonly replyRate = computed(() => {
    const f = this.funnel();
    return f && f.sent ? `${Math.round((f.replied / f.sent) * 100)}%` : '—';
  });

  constructor() {
    effect(() => {
      this.state.version();
      this.load();
    });
  }

  ngOnInit() {
    this.state.refresh();
  }

  private load() {
    this.api.items({ kind: 'freela', status: 'novo', minScore: CLASS_B, sort: 'score', pageSize: 25 }).subscribe({
      next: (r) => {
        this.queue.set(r.items.filter((i) => !i.hasDraft));
        this.cursor.set(Math.min(this.cursor(), Math.max(0, this.queue().length - 1)));
        this.loading.set(false);
      },
      error: () => this.loading.set(false),
    });
    this.api.items({ status: 'novo,interessa', sort: 'score', pageSize: 100 }).subscribe((r) => this.ready.set(r.items.filter((i) => i.hasDraft)));
    this.api.funnel().subscribe((f) => this.due.set(f.followupsDue));
  }

  protected attack(it: Item) {
    this.api.attack(it.id).subscribe({
      next: () => {
        this.msg.set(`"${it.title}" entrou na esteira. Pode seguir escolhendo: acompanhe em Esteira, a proposta aparece em "Prontas" quando terminar.`);
        this.queue.update((q) => q.filter((x) => x.id !== it.id));
        this.state.watchAttacks();
      },
      error: (e) => this.msg.set(errMsg(e)),
    });
  }

  protected discard(it: Item) {
    this.queue.update((q) => q.filter((x) => x.id !== it.id));
    this.api.update(it.id, { status: 'descartado' }).subscribe({ next: () => this.state.refresh(), error: () => this.load() });
  }

  protected importJob() {
    this.importing.set(true);
    this.api.importJob({ url: this.importUrl().trim() || undefined, text: this.importText().trim() || undefined }).subscribe({
      next: (it) => {
        this.importing.set(false);
        this.importUrl.set('');
        this.importText.set('');
        this.state.open(it.id);
        this.load();
      },
      error: (e) => {
        this.importing.set(false);
        this.msg.set(errMsg(e, 'Não consegui importar. Se o site bloqueou, cole o texto da vaga.'));
      },
    });
  }

  protected onKey(e: KeyboardEvent) {
    const tag = (e.target as HTMLElement)?.tagName;
    if (this.state.openItemId() || ['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) || e.ctrlKey || e.metaKey || e.altKey) return;
    const q = this.queue();
    const it = q[this.cursor()];
    switch (e.key.toLowerCase()) {
      case 'j': this.cursor.set(Math.min(q.length - 1, this.cursor() + 1)); break;
      case 'k': this.cursor.set(Math.max(0, this.cursor() - 1)); break;
      case 'enter': if (it) this.state.open(it.id); break;
      case 'a': if (it) this.attack(it); break;
      case 'x': if (it) this.discard(it); break;
      default: return;
    }
    e.preventDefault();
  }
}
