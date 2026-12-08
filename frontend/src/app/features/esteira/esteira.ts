import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, effect, inject, signal } from '@angular/core';
import { ApiService, errMsg } from '../../core/api.service';
import { AppState } from '../../core/app-state';
import { CLASS_B, CLASS_STYLE } from '../../domain/kinds';
import { AttackJob, Item, Proposal, ReadyProposal } from '../../domain/types';
import { relative } from '../../shared/format';
import { BidFields } from '../../shared/bid-fields';

const STEPS = [
  { key: 'batedor', label: 'Batedor' },
  { key: 'estrategista', label: 'Estrategista' },
  { key: 'redator', label: 'Redator' },
  { key: 'critico', label: 'Crítico' },
];

const FINAL_LABEL: Record<string, { text: string; cls: string }> = {
  pronto: { text: '✓ pronto', cls: 'text-sf-accent' },
  ignorado: { text: '✋ não vale atacar', cls: 'text-amber-300' },
  erro: { text: '✕ falhou', cls: 'text-red-300' },
  cancelado: { text: '⊘ cancelado', cls: 'text-sf-muted' },
};

function dur(sec: number): string {
  if (sec < 0 || !Number.isFinite(sec)) return '';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return m ? `${m}m ${String(s).padStart(2, '0')}s` : `${s}s`;
}

/**
 * Esteira de ataques: escolha vários jobs de uma vez, acompanhe cada um nó a nó (sem travar a tela) e envie as
 * propostas prontas com "copiar e abrir". O processamento corre no backend, com paralelismo limitado pela cota.
 */
@Component({
  selector: 'sf-esteira',
  imports: [BidFields],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 class="text-2xl font-bold tracking-tight">Esteira</h1>
        <p class="mt-1 text-sm text-sf-muted">Escolha os alvos, deixe os agentes trabalharem em paralelo e envie o que ficar pronto.</p>
      </div>
      <div class="flex flex-wrap gap-2">
        @if ((board()?.queued ?? 0) > 0) {
          <button type="button" class="btn text-xs" (click)="cancelQueued()">Esvaziar fila</button>
        }
        @if (history().length) {
          <button type="button" class="btn text-xs text-sf-muted" (click)="clearFinished()">Limpar concluídos</button>
        }
      </div>
    </section>

    <!-- Painel de controle -->
    <section class="mt-5 grid grid-cols-2 gap-3 md:grid-cols-5">
      <div class="card p-4">
        <div class="kpi-label">Processando</div>
        <div class="kpi" [class.text-violet-300]="(board()?.running ?? 0) > 0">{{ board()?.running ?? 0 }}<span class="text-sm text-sf-muted"> / {{ board()?.concurrency ?? '–' }}</span></div>
        <div class="text-xs text-sf-muted">em paralelo</div>
      </div>
      <div class="card p-4">
        <div class="kpi-label">Na fila</div>
        <div class="kpi">{{ board()?.queued ?? 0 }}</div>
        <div class="text-xs text-sf-muted">@if (eta()) { termina em ~{{ eta() }} } @else { &nbsp; }</div>
      </div>
      <div class="card p-4">
        <div class="kpi-label">Prontas para enviar</div>
        <div class="kpi text-sf-accent">{{ ready().length }}</div>
        <div class="text-xs text-sf-muted">hoje: {{ sentToday() }} / {{ goal() }} enviadas</div>
      </div>
      <div class="card p-4">
        <div class="kpi-label">Cota de IA</div>
        @if (board()?.llm; as l) {
          @if (l.dailyLimit) {
            <div class="kpi" [class.text-amber-300]="(l.attacksLeft ?? 0) < 2">{{ l.attacksLeft }}</div>
            <div class="text-xs text-sf-muted">ataques ainda cabem ({{ l.usedToday }}/{{ l.dailyLimit }} req.)</div>
          } @else {
            <div class="kpi">∞</div><div class="text-xs text-sf-muted">sem limite diário</div>
          }
        }
      </div>
      <div class="card col-span-2 p-4 md:col-span-1">
        <div class="kpi-label">Tempo médio</div>
        <div class="kpi">{{ avg() || '—' }}</div>
        <div class="text-xs text-sf-muted">limite {{ board()?.timeoutMin ?? '–' }} min por job</div>
      </div>
    </section>

    @if (board()?.paused === 'cota') {
      <div class="mt-4 rounded-lg border border-amber-400/30 bg-amber-400/10 p-3 text-sm text-amber-200">
        Fila pausada: a cota diária de IA acabou. Os jobs continuam na fila e voltam a rodar sozinhos quando a cota renovar.
      </div>
    } @else if (board()?.paused === 'ia-desligada' || !state.llmEnabled()) {
      <div class="mt-4 rounded-lg border border-sf-border bg-sf-surface p-3 text-sm text-sf-muted">
        IA desligada: defina OPENROUTER_API_KEY ou OLLAMA_MODEL no backend/.env para os agentes processarem a esteira.
      </div>
    } @else if (board() && !board()!.worker) {
      <div class="mt-4 rounded-lg border border-amber-400/30 bg-amber-400/10 p-3 text-sm text-amber-200">Esta API está com ATTACK_WORKER=off: os jobs ficam na fila sem rodar.</div>
    }
    @if (msg()) {
      <div class="mt-4 flex items-start gap-3 rounded-lg border border-sf-border bg-sf-surface p-3 text-sm">
        <span class="flex-1">{{ msg() }}</span>
        <button type="button" class="text-sf-muted hover:text-sf-text" (click)="msg.set('')">✕</button>
      </div>
    }

    <div class="mt-6 grid gap-6 lg:grid-cols-[380px_1fr]">
      <!-- Coluna esquerda: processando + escolher -->
      <div class="min-w-0 space-y-6">
        <section>
          <h2 class="section-title">⚙ Processando agora</h2>
          <div class="mt-2 space-y-2">
            @for (j of active(); track j.id) {
              <div class="card p-3" [class.border-violet-400/40]="j.status === 'rodando'">
                <div class="flex items-start gap-2">
                  <span class="mt-0.5 grid h-6 w-7 shrink-0 place-items-center rounded text-[11px] font-bold" [class]="classStyle[j.classe]">{{ j.classe }}</span>
                  <button type="button" class="min-w-0 flex-1 text-left" (click)="state.open(j.itemId)">
                    <div class="truncate text-sm font-medium hover:text-sf-accent">{{ j.title }}</div>
                    <div class="text-xs text-sf-muted">
                      {{ j.sourceName }}
                      @if (j.status === 'fila') { · {{ j.position }}º na fila } @else { · {{ elapsed(j) }} }
                      @if (j.attempts > 1) { · tentativa {{ j.attempts }} }
                      @if (j.origin === 'auto') { · automático }
                      @if (j.force) { · forçado }
                    </div>
                  </button>
                  <button type="button" class="shrink-0 text-xs text-sf-muted hover:text-red-300" title="Cancelar" (click)="cancel(j)">✕</button>
                </div>
                @if (j.status === 'rodando') {
                  <div class="mt-2.5 grid grid-cols-4 gap-1">
                    @for (s of steps; track s.key; let i = $index) {
                      <div>
                        <div class="h-1.5 rounded-full"
                             [class]="i < stepIndex(j) ? 'bg-sf-accent' : i === stepIndex(j) ? 'animate-pulse bg-violet-400' : 'bg-sf-raised'"></div>
                        <div class="mt-1 text-[10px]" [class]="i === stepIndex(j) ? 'text-violet-300' : 'text-sf-muted'">{{ s.label }}</div>
                      </div>
                    }
                  </div>
                } @else if (j.error) {
                  <p class="mt-1.5 text-xs text-amber-300/80">{{ j.error }}</p>
                }
              </div>
            } @empty {
              <div class="card p-4 text-sm text-sf-muted">Nada rodando. Escolha jobs abaixo e mande para a esteira.</div>
            }
          </div>
        </section>

        <section>
          <div class="flex items-baseline justify-between gap-2">
            <h2 class="section-title">⚔ Escolher alvos</h2>
            <span class="text-xs text-sf-muted">freelas novos, nota ≥ {{ minScore }}</span>
          </div>
          <div class="mt-2 flex flex-wrap items-center gap-2">
            <button type="button" class="btn text-xs" [disabled]="!candidates().length" (click)="selectTop()">Selecionar os {{ topN() }} melhores</button>
            @if (selected().size) { <button type="button" class="text-xs text-sf-muted hover:text-sf-text" (click)="clearSelection()">limpar</button> }
            <button type="button" class="btn btn-primary ml-auto text-xs" [disabled]="!selected().size || busy() || !state.llmEnabled()" (click)="enqueueSelected()">
              ⚔ Mandar {{ selected().size || '' }} para a esteira
            </button>
          </div>
          @if (overBudget()) {
            <p class="mt-2 text-xs text-amber-300">A cota de hoje paga cerca de {{ board()?.llm?.attacksLeft }} ataque(s); o resto espera a cota renovar.</p>
          }
          <div class="mt-2 space-y-1">
            @for (it of candidates(); track it.id) {
              <label class="flex cursor-pointer items-center gap-2.5 rounded-lg border px-2.5 py-2 transition"
                     [class]="selected().has(it.id) ? 'border-sf-accent/50 bg-sf-raised' : 'border-transparent hover:border-sf-border hover:bg-sf-surface'">
                <input type="checkbox" class="accent-emerald-400" [checked]="selected().has(it.id)" (change)="toggle(it.id)" />
                <span class="grid h-6 w-9 shrink-0 place-items-center rounded text-[11px] font-bold tabular-nums" [class]="classStyle[it.classe]">{{ it.classe }} {{ it.llmScore ?? it.score }}</span>
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-sm">{{ it.title }}</span>
                  <span class="block text-xs text-sf-muted">
                    {{ it.sourceName }} · {{ rel(it.publishedAt ?? it.firstSeenAt) }}
                    @if (it.bids !== undefined) { <span [class.text-amber-300]="it.bids > 25">· {{ it.bids }} propostas</span> }
                    @if (it.budget) { · {{ it.budget }} }
                  </span>
                </span>
                <button type="button" class="shrink-0 text-xs text-sf-muted hover:text-sf-text" title="Ver dossiê" (click)="$event.preventDefault(); state.open(it.id)">ⓘ</button>
              </label>
            } @empty {
              <div class="card p-4 text-sm text-sf-muted">@if (loadingCandidates()) { Carregando… } @else { Nenhum freela novo sem proposta. Rode uma coleta ou cole uma vaga em Hoje. }</div>
            }
          </div>
        </section>
      </div>

      <!-- Coluna direita: prontas para enviar -->
      <div class="min-w-0 space-y-6">
        <section>
          <div class="flex items-baseline justify-between gap-2">
            <h2 class="section-title">✉ Prontas para enviar</h2>
            <span class="text-xs text-sf-muted">copie, cole na plataforma e marque como enviada</span>
          </div>
          <div class="mt-2 space-y-3">
            @for (r of ready(); track r.item.id) {
              @let p = proposalOf(r);
              <article class="card p-4">
                <header class="flex items-start gap-3">
                  <span class="grid h-9 w-11 shrink-0 place-items-center rounded-md text-xs font-bold leading-none" [class]="classStyle[r.item.classe]">
                    <span>{{ r.item.classe }}<span class="block text-[10px] font-medium opacity-80">{{ r.item.llmScore ?? r.item.score }}</span></span>
                  </span>
                  <div class="min-w-0 flex-1">
                    <button type="button" class="block max-w-full truncate text-left font-medium hover:text-sf-accent" (click)="state.open(r.item.id)">{{ r.item.title }}</button>
                    <div class="mt-0.5 flex flex-wrap gap-x-2 text-xs text-sf-muted">
                      <span>{{ r.item.sourceName }}</span>
                      <span>· {{ rel(r.item.publishedAt ?? r.item.firstSeenAt) }}</span>
                      @if (r.item.bids !== undefined) { <span [class.text-amber-300]="r.item.bids > 25">· {{ r.item.bids }} concorrentes</span> }
                      @if (r.analysis) { <span>· chance {{ r.analysis.chanceVitoria }}%</span> }
                    </div>
                  </div>
                  @if (r.proposals.length > 1) {
                    <div class="flex shrink-0 gap-1">
                      @for (v of r.proposals; track v.id; let i = $index) {
                        <button type="button" class="rounded-md px-2 py-1 text-xs tabular-nums transition"
                                [class]="v.id === p.id ? 'bg-sf-accent/20 text-sf-accent' : 'text-sf-muted hover:bg-sf-raised'"
                                [title]="v.approach ?? ''" (click)="pick(r.item.id, i)">
                          {{ v.variant }}@if (v.critiqueScore !== undefined) { · {{ v.critiqueScore }} }
                        </button>
                      }
                    </div>
                  }
                </header>

                @if (p.approach) { <p class="mt-2 text-xs text-sf-muted">Abordagem: {{ p.approach }}</p> }
                <div class="mt-2 whitespace-pre-wrap rounded-lg bg-sf-raised p-3 text-sm leading-relaxed"
                     [class.max-h-40]="!expanded().has(r.item.id)" [class.overflow-hidden]="!expanded().has(r.item.id)">{{ p.text }}</div>
                <div class="mt-1 flex flex-wrap items-center gap-x-3 text-xs text-sf-muted">
                  <button type="button" class="hover:text-sf-text" (click)="toggleExpand(r.item.id)">{{ expanded().has(r.item.id) ? 'recolher' : 'ler tudo' }}</button>
                  <span>{{ p.text.length }} caracteres</span>
                  @if (!p.bid && p.price) { <span>· {{ p.price }}</span> }
                  @if (!p.bid && p.timeline) { <span>· {{ p.timeline }}</span> }
                  @if (p.critique?.problemas?.length) {
                    <span class="text-amber-300" [title]="p.critique!.problemas.join('\\n')">· ⚠ {{ p.critique!.problemas.length }} ponto(s) para revisar</span>
                  }
                </div>

                @if (p.bid) { <div class="mt-3"><sf-bid-fields [proposal]="p" [budget]="r.item.budget" /></div> }

                <footer class="mt-3 flex flex-wrap items-center gap-2">
                  <button type="button" class="btn btn-primary" (click)="copyAndOpen(r, p)">
                    {{ copiedId() === p.id ? '✓ Copiado, job aberto' : '⧉ Copiar e abrir job' }}
                  </button>
                  <button type="button" class="btn" [disabled]="busy()" (click)="markSent(r, p)">✓ Enviei</button>
                  <button type="button" class="btn text-sf-muted" (click)="state.open(r.item.id)">Editar</button>
                  <button type="button" class="ml-auto text-xs text-sf-muted hover:text-red-300" (click)="discard(r)">descartar job</button>
                </footer>
              </article>
            } @empty {
              <div class="card p-8 text-center text-sm text-sf-muted">
                Nenhuma proposta esperando. As que a esteira terminar aparecem aqui sozinhas.
              </div>
            }
          </div>
        </section>

        @if (history().length) {
          <section>
            <h2 class="section-title">Últimas 24 h</h2>
            <div class="mt-2 divide-y divide-sf-border rounded-xl border border-sf-border">
              @for (j of history(); track j.id) {
                <div class="flex items-center gap-3 px-3 py-2 text-sm">
                  <span class="w-32 shrink-0 text-xs" [class]="finalLabel[j.status].cls">{{ finalLabel[j.status].text }}</span>
                  <button type="button" class="min-w-0 flex-1 truncate text-left hover:text-sf-accent" [title]="j.error ?? ''" (click)="state.open(j.itemId)">
                    {{ j.title }}
                    @if (j.error && j.status === 'erro') { <span class="block truncate text-xs text-red-300/80">{{ j.error }}</span> }
                  </button>
                  <span class="hidden shrink-0 text-xs text-sf-muted sm:inline">{{ rel(j.finishedAt) }}@if (j.startedAt && j.finishedAt) { · {{ took(j) }} }</span>
                  @if (j.status !== 'pronto') {
                    <button type="button" class="btn shrink-0 !px-2 !py-1 text-xs" (click)="retry(j)"
                            [title]="j.status === 'ignorado' ? 'Escrever proposta mesmo assim' : 'Tentar de novo'">
                      {{ j.status === 'ignorado' ? 'forçar' : '↻ de novo' }}
                    </button>
                  }
                </div>
              }
            </div>
          </section>
        }
      </div>
    </div>
  `,
})
export class Esteira implements OnInit {
  protected readonly state = inject(AppState);
  private readonly api = inject(ApiService);

  protected readonly minScore = CLASS_B;
  protected readonly steps = STEPS;
  protected readonly classStyle = CLASS_STYLE;
  protected readonly finalLabel = FINAL_LABEL;
  protected readonly rel = relative;

  protected readonly candidatesRaw = signal<Item[]>([]);
  protected readonly loadingCandidates = signal(true);
  protected readonly ready = signal<ReadyProposal[]>([]);
  protected readonly selected = signal(new Set<string>());
  protected readonly variantIdx = signal<Record<string, number>>({});
  protected readonly expanded = signal(new Set<string>());
  protected readonly copiedId = signal<number | null>(null);
  protected readonly busy = signal(false);
  protected readonly msg = signal('');
  private readonly now = signal(Date.now());

  protected readonly board = this.state.board;
  protected readonly active = computed(() => (this.board()?.jobs ?? []).filter((j) => j.status === 'rodando' || j.status === 'fila'));
  protected readonly history = computed(() => (this.board()?.jobs ?? []).filter((j) => j.status !== 'rodando' && j.status !== 'fila'));
  protected readonly candidates = computed(() => {
    const busyIds = new Set(this.active().map((j) => j.itemId));
    return this.candidatesRaw().filter((i) => !i.hasDraft && !busyIds.has(i.id));
  });
  protected readonly topN = computed(() => {
    const left = this.board()?.llm.attacksLeft;
    return Math.max(1, Math.min(this.candidates().length, left === null || left === undefined ? 5 : Math.max(1, left), 8));
  });
  protected readonly overBudget = computed(() => {
    const left = this.board()?.llm.attacksLeft;
    return left !== null && left !== undefined && this.selected().size > left;
  });
  protected readonly eta = computed(() => {
    const s = this.board()?.etaSeconds;
    return s ? dur(s) : '';
  });
  protected readonly avg = computed(() => {
    const s = this.board()?.avgSeconds;
    return s ? dur(s) : '';
  });
  protected readonly sentToday = computed(() => this.state.stats()?.funnel?.sentToday ?? 0);
  protected readonly goal = computed(() => this.state.stats()?.dailyGoal ?? 5);

  constructor() {
    effect(() => {
      this.state.version();
      this.load();
    });
    // relógio dos jobs rodando (só anda enquanto houver algum)
    const clock = setInterval(() => {
      if (this.active().some((j) => j.status === 'rodando')) this.now.set(Date.now());
    }, 1000);
    inject(DestroyRef).onDestroy(() => clearInterval(clock));
  }

  ngOnInit() {
    this.state.watchAttacks();
  }

  private load() {
    this.api.items({ kind: 'freela', status: 'novo', minScore: CLASS_B, sort: 'score', pageSize: 40 }).subscribe({
      next: (r) => {
        this.candidatesRaw.set(r.items);
        this.loadingCandidates.set(false);
      },
      error: () => this.loadingCandidates.set(false),
    });
    this.api.readyProposals().subscribe({ next: (r) => this.ready.set(r), error: (e) => this.msg.set(errMsg(e)) });
  }

  // ---------- escolher ----------
  protected toggle(id: string) {
    this.selected.update((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  protected clearSelection() {
    this.selected.set(new Set());
  }

  protected selectTop() {
    this.selected.set(new Set(this.candidates().slice(0, this.topN()).map((i) => i.id)));
  }

  protected enqueueSelected() {
    const ids = [...this.selected()];
    this.busy.set(true);
    this.api.enqueue(ids).subscribe({
      next: (r) => {
        this.busy.set(false);
        this.selected.set(new Set());
        const skip = r.skipped.length ? ` ${r.skipped.length} já estava(m) na esteira.` : '';
        this.msg.set(`${r.queued.length} job(s) na esteira. Pode seguir trabalhando: as propostas aparecem à direita quando ficarem prontas.${skip}`);
        this.state.watchAttacks();
      },
      error: (e) => {
        this.busy.set(false);
        this.msg.set(errMsg(e));
      },
    });
  }

  // ---------- acompanhar ----------
  protected stepIndex(j: AttackJob) {
    return Math.max(0, STEPS.findIndex((s) => s.key === j.stage));
  }

  protected elapsed(j: AttackJob) {
    return j.startedAt ? dur((this.now() - Date.parse(j.startedAt)) / 1000) : '';
  }

  protected took(j: AttackJob) {
    return dur((Date.parse(j.finishedAt!) - Date.parse(j.startedAt!)) / 1000);
  }

  protected cancel(j: AttackJob) {
    this.api.cancelAttack(j.id).subscribe({ next: () => this.state.watchAttacks(), error: (e) => this.msg.set(errMsg(e)) });
  }

  protected retry(j: AttackJob) {
    this.api.retryAttack(j.id).subscribe({ next: () => this.state.watchAttacks(), error: (e) => this.msg.set(errMsg(e)) });
  }

  protected cancelQueued() {
    this.api.cancelQueued().subscribe({
      next: (r) => {
        this.msg.set(`${r.cancelled} job(s) tirados da fila. Os que já estavam rodando terminam normalmente.`);
        this.state.watchAttacks();
      },
      error: (e) => this.msg.set(errMsg(e)),
    });
  }

  protected clearFinished() {
    this.api.clearFinished().subscribe({ next: () => this.state.watchAttacks(), error: (e) => this.msg.set(errMsg(e)) });
  }

  // ---------- enviar ----------
  protected proposalOf(r: ReadyProposal): Proposal {
    const i = this.variantIdx()[r.item.id] ?? 0;
    return r.proposals[Math.min(i, r.proposals.length - 1)];
  }

  protected pick(itemId: string, i: number) {
    this.variantIdx.update((m) => ({ ...m, [itemId]: i }));
  }

  protected toggleExpand(id: string) {
    this.expanded.update((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  /** O envio continua humano: copia o texto e abre a página do job para você colar. */
  protected async copyAndOpen(r: ReadyProposal, p: Proposal) {
    try {
      await navigator.clipboard.writeText(p.text);
      this.copiedId.set(p.id);
    } catch {
      this.msg.set('Não consegui copiar automaticamente: selecione o texto e copie à mão.');
    }
    window.open(r.item.url, '_blank', 'noopener');
  }

  protected markSent(r: ReadyProposal, p: Proposal) {
    this.busy.set(true);
    this.api.markSent(p.id).subscribe({
      next: () => {
        this.busy.set(false);
        this.ready.update((list) => list.filter((x) => x.item.id !== r.item.id));
        this.msg.set(`"${r.item.title}" marcada como enviada (variante ${p.variant}). O follow-up aparece em Hoje daqui a 2 dias.`);
        this.state.bump();
      },
      error: (e) => {
        this.busy.set(false);
        this.msg.set(errMsg(e));
      },
    });
  }

  protected discard(r: ReadyProposal) {
    this.ready.update((list) => list.filter((x) => x.item.id !== r.item.id));
    this.api.update(r.item.id, { status: 'descartado' }).subscribe({ next: () => this.state.refresh(), error: () => this.load() });
  }
}
