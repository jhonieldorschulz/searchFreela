import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { BidFields } from './bid-fields';
import { ApiService, errMsg } from '../core/api.service';
import { AppState } from '../core/app-state';
import { CLASS_HINT, CLASS_STYLE, STAGE_LABEL, STATUS_LABEL, effectiveScore } from '../domain/kinds';
import { Dossier, EventType, ItemStatus, JobGraph, Proposal } from '../domain/types';
import { relative, shortDate } from './format';

const FLOW: ItemStatus[] = ['novo', 'interessa', 'candidatado', 'conversa', 'ganho', 'perdido', 'descartado'];
const EVENT_LABEL: Record<EventType, string> = {
  enviada: 'Proposta enviada', visualizada: 'Cliente visualizou', respondida: 'Cliente respondeu', entrevista: 'Entrevista/chamada',
  ganho: 'Contratado 🎉', perdido: 'Perdido', followup: 'Follow-up enviado', nota: 'Nota',
};

/** Painel lateral com o dossiê completo do job: análise, propostas, envio assistido e acompanhamento. */
@Component({
  selector: 'sf-item-drawer',
  imports: [FormsModule, RouterLink, BidFields],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': 'close()' },
  template: `
    @if (state.openItemId()) {
      <div class="fixed inset-0 z-30 bg-black/50" (click)="close()"></div>
      <aside class="fixed inset-y-0 right-0 z-40 flex w-full max-w-2xl flex-col border-l border-sf-border bg-sf-bg shadow-2xl"
             role="dialog" aria-label="Detalhes do job">
        @if (d(); as d) {
          @let it = d.item;
          <!-- Cabeçalho -->
          <header class="flex items-start gap-3 border-b border-sf-border p-4">
            <div class="grid h-11 w-12 shrink-0 place-items-center rounded-lg text-sm font-bold leading-none" [class]="classStyle[it.classe]"
                 [title]="classHint[it.classe]">
              <span>{{ it.classe }}<span class="block text-[10px] opacity-80">{{ score(it) }}</span></span>
            </div>
            <div class="min-w-0 flex-1">
              <div class="text-xs text-sf-muted">
                {{ it.sourceName }}@if (it.company) { · {{ it.company }} } · publicado {{ rel(it.publishedAt ?? it.firstSeenAt) }}
                @if (d.bids !== null) { · <span [class.text-amber-300]="d.bids > 25">{{ d.bids }} propostas concorrentes</span> }
              </div>
              <h2 class="mt-0.5 text-base font-semibold leading-snug">{{ it.title }}</h2>
              <div class="mt-1.5 flex flex-wrap gap-1.5">
                @if (it.budget) { <span class="chip !text-sf-text">💰 {{ it.budget }}</span> }
                @if (it.contract) { <span class="chip">{{ it.contract }}</span> }
                @if (it.deadline) { <span class="chip">⏳ {{ date(it.deadline) }}</span> }
                @for (t of it.tags.slice(0, 6); track t) { <span class="chip">{{ t }}</span> }
              </div>
            </div>
            <button type="button" class="btn !px-2 !py-1" title="Fechar (Esc)" (click)="close()">✕</button>
          </header>

          <div class="flex-1 space-y-5 overflow-y-auto p-4">
            <!-- Etapa no funil -->
            <div class="flex flex-wrap gap-1">
              @for (s of flow; track s) {
                <button type="button" (click)="setStatus(s)"
                        class="rounded-md px-2 py-1 text-xs transition"
                        [class]="it.status === s ? 'bg-sf-accent/20 text-sf-accent' : 'text-sf-muted hover:bg-sf-raised'">
                  {{ statusLabel[s] }}
                </button>
              }
            </div>

            @if (error()) { <div class="rounded-lg border border-red-400/30 bg-red-400/10 p-3 text-sm text-red-300">{{ error() }}</div> }

            <!-- Ação principal -->
            @if (attacking()) {
              <div class="flex items-center gap-3 rounded-lg border border-violet-400/30 bg-violet-400/5 p-3 text-sm">
                <span class="h-2 w-2 animate-pulse rounded-full bg-violet-300"></span>
                <span>
                  {{ stageLabel[d.attack!.stage] }}@if (d.attack!.stage === 'fila' && d.attack!.position) { ({{ d.attack!.position }}º) }
                  <span class="block text-xs text-sf-muted">modelos gratuitos levam 1–5 min; pode fechar este painel e acompanhar na <a routerLink="/esteira" class="text-sf-accent hover:underline" (click)="close()">Esteira</a></span>
                </span>
                @if (d.attack!.jobId) {
                  <button type="button" class="ml-auto shrink-0 text-xs text-sf-muted hover:text-red-300" (click)="cancelAttack(d.attack!.jobId!)">cancelar</button>
                }
              </div>
            } @else if (!d.proposals.length || d.attack?.stage === 'ignorado') {
              <div class="rounded-lg border border-sf-border bg-sf-surface p-3">
                @if (d.attack?.stage === 'ignorado') {
                  <p class="text-sm text-amber-300">✋ O estrategista recomenda não atacar: {{ d.analysis?.motivo }}</p>
                  <button type="button" class="btn mt-2" (click)="attack(true)">Escrever proposta mesmo assim</button>
                } @else if (d.attack?.stage === 'erro' || d.attack?.stage === 'cancelado') {
                  <p class="text-sm" [class]="d.attack?.stage === 'erro' ? 'text-red-300' : 'text-sf-muted'">
                    {{ d.attack?.stage === 'erro' ? 'Os agentes falharam: ' + (d.attack?.error ?? '') : 'Ataque cancelado.' }}
                  </p>
                  <button type="button" class="btn btn-primary mt-2" (click)="attack()">Tentar de novo</button>
                } @else {
                  <p class="text-sm text-sf-muted">Os agentes leem a página do job, avaliam a concorrência e escrevem 2 propostas revisadas.</p>
                  <button type="button" class="btn btn-primary mt-2" [disabled]="!state.llmEnabled()" (click)="attack()">⚔ Atacar este job</button>
                  @if (!state.llmEnabled()) { <p class="mt-2 text-xs text-sf-muted">Defina OPENROUTER_API_KEY (gratuita em openrouter.ai) ou um Ollama local no backend/.env para ligar os agentes.</p> }
                }
              </div>
            }

            <!-- Análise do estrategista -->
            @if (d.analysis; as a) {
              <section>
                <h3 class="section-title">Análise do estrategista</h3>
                <div class="mt-2 grid grid-cols-2 gap-3">
                  <div class="card p-3">
                    <div class="text-xs text-sf-muted">Adequação</div>
                    <div class="mt-1 h-1.5 rounded bg-sf-raised"><div class="h-1.5 rounded bg-sf-accent" [style.width.%]="a.adequacao"></div></div>
                    <div class="mt-1 text-sm font-semibold tabular-nums">{{ a.adequacao }}</div>
                  </div>
                  <div class="card p-3">
                    <div class="text-xs text-sf-muted">Chance de vitória</div>
                    <div class="mt-1 h-1.5 rounded bg-sf-raised"><div class="h-1.5 rounded bg-sky-400" [style.width.%]="a.chanceVitoria"></div></div>
                    <div class="mt-1 text-sm font-semibold tabular-nums">{{ a.chanceVitoria }}</div>
                  </div>
                </div>
                <p class="mt-3 text-sm"><b [class]="a.decisao === 'atacar' ? 'text-sf-accent' : 'text-amber-300'">{{ a.decisao === 'atacar' ? '⚔ Atacar' : '✋ Ignorar' }}:</b> {{ a.motivo }}</p>
                <dl class="mt-3 space-y-2 text-sm">
                  <div><dt class="text-xs text-sf-muted">Dor do cliente</dt><dd>{{ a.dorDoCliente }}</dd></div>
                  <div><dt class="text-xs text-sf-muted">Ângulo vencedor</dt><dd>{{ a.angulo }}</dd></div>
                  <div class="grid grid-cols-2 gap-3">
                    <div><dt class="text-xs text-sf-muted">Preço sugerido</dt><dd>{{ a.precoSugerido }}</dd></div>
                    <div><dt class="text-xs text-sf-muted">Prazo sugerido</dt><dd>{{ a.prazoSugerido }}</dd></div>
                  </div>
                  @if (a.sinaisDoCliente) { <div><dt class="text-xs text-sf-muted">Sinais do cliente</dt><dd>{{ a.sinaisDoCliente }}</dd></div> }
                  @if (a.riscos.length) {
                    <div><dt class="text-xs text-sf-muted">Riscos</dt>
                      <dd><ul class="list-inside list-disc text-amber-200/90">@for (r of a.riscos; track r) { <li>{{ r }}</li> }</ul></dd></div>
                  }
                  @if (a.requisitosOcultos.length) {
                    <div><dt class="text-xs text-sf-muted">Requisitos não escritos</dt>
                      <dd><ul class="list-inside list-disc">@for (r of a.requisitosOcultos; track r) { <li>{{ r }}</li> }</ul></dd></div>
                  }
                  @if (d.evidence.length) {
                    <div><dt class="text-xs text-sf-muted">Provas do Arsenal usadas</dt>
                      <dd class="flex flex-wrap gap-1.5">@for (e of d.evidence; track e.id) { <span class="chip !text-sf-text">{{ e.title }}</span> }</dd></div>
                  } @else {
                    <div class="text-xs text-amber-300">Nenhuma prova do Arsenal se aplica a este job. Cadastre trabalhos reais na aba Arsenal.</div>
                  }
                </dl>
              </section>
            }

            <!-- Propostas -->
            @if (d.proposals.length) {
              <section>
                <div class="flex items-center gap-2">
                  <h3 class="section-title">Propostas</h3>
                  <div class="ml-2 flex gap-1">
                    @for (p of d.proposals; track p.id) {
                      <button type="button" (click)="selectProposal(p)"
                              class="rounded-md px-2 py-0.5 text-xs"
                              [class]="current()?.id === p.id ? 'bg-sf-raised text-sf-text' : 'text-sf-muted hover:text-sf-text'">
                        {{ p.variant }}@if (p.status === 'enviada') { ✓ }
                      </button>
                    }
                  </div>
                  @if (!attacking() && it.status !== 'candidatado') {
                    <button type="button" class="ml-auto text-xs text-sf-muted hover:text-sf-text" (click)="attack(true)">↻ reescrever</button>
                  }
                </div>
                @if (current(); as p) {
                  @if (p.approach) { <p class="mt-1 text-xs text-sf-muted">Abordagem: {{ p.approach }}</p> }
                  <textarea class="input mt-2 h-72 w-full resize-y font-[inherit] leading-relaxed" [(ngModel)]="draftText"
                            [readonly]="p.status === 'enviada'"></textarea>
                  <div class="mt-1 flex justify-between text-xs text-sf-muted">
                    <span>{{ draftText().length }} caracteres</span>
                    @if (p.critiqueScore !== undefined) {
                      <span [title]="(p.critique?.problemas ?? []).join(' · ')">Nota do crítico: <b class="text-sf-text">{{ p.critiqueScore }}</b></span>
                    }
                  </div>
                  <div class="mt-2 grid grid-cols-2 gap-2">
                    <label class="text-xs text-sf-muted">Valor<input class="input mt-1 w-full" [(ngModel)]="draftPrice" [readonly]="p.status === 'enviada'" /></label>
                    <label class="text-xs text-sf-muted">Prazo<input class="input mt-1 w-full" [(ngModel)]="draftTimeline" [readonly]="p.status === 'enviada'" /></label>
                  </div>
                  @if (p.bid) { <div class="mt-2"><sf-bid-fields [proposal]="p" [budget]="d.item.budget" /></div> }
                  @if (p.status !== 'enviada') {
                    <div class="mt-3 flex flex-wrap items-center gap-2">
                      <button type="button" class="btn btn-primary" (click)="copyAndOpen(p)">
                        {{ copied() ? '✓ Copiado — cole na plataforma' : '📋 Copiar e abrir o job' }}
                      </button>
                      <button type="button" class="btn" (click)="markSent(p)">✓ Já enviei esta</button>
                      @if (dirty()) { <button type="button" class="btn" (click)="saveDraft(p)">Salvar edição</button> }
                    </div>
                    <p class="mt-2 text-xs text-sf-muted">O envio é sempre seu: plataformas banem contas que enviam por robô.</p>
                  } @else {
                    <p class="mt-2 text-xs text-sf-accent">Enviada {{ rel(p.sentAt) }}.</p>
                  }
                  @if (p.critique?.problemas?.length) {
                    <details class="mt-3 text-xs text-sf-muted">
                      <summary class="cursor-pointer">O que o crítico apontou</summary>
                      <ul class="mt-1 list-inside list-disc">@for (x of p.critique!.problemas; track x) { <li>{{ x }}</li> }</ul>
                    </details>
                  }
                }
              </section>
            }

            <!-- Acompanhamento -->
            @if (['candidatado', 'conversa', 'ganho', 'perdido'].includes(it.status)) {
              <section>
                <h3 class="section-title">Acompanhamento</h3>
                <div class="mt-2 flex flex-wrap gap-1.5">
                  @for (t of trackEvents; track t) {
                    <button type="button" class="btn !px-2 !py-1 text-xs" (click)="addEvent(t)">{{ eventLabel[t] }}</button>
                  }
                  <button type="button" class="btn !px-2 !py-1 text-xs" [disabled]="busy()" (click)="followup()">✍ Gerar follow-up</button>
                </div>
                @if (followupText()) {
                  <textarea class="input mt-2 h-28 w-full" [(ngModel)]="followupText"></textarea>
                  <div class="mt-1 flex gap-2">
                    <button type="button" class="btn btn-primary !py-1 text-xs" (click)="copyFollowup()">📋 Copiar e abrir</button>
                    <button type="button" class="btn !py-1 text-xs" (click)="addEvent('followup'); followupText.set('')">Registrar como enviado</button>
                  </div>
                }
                <ol class="mt-3 space-y-1 border-l border-sf-border pl-3 text-xs">
                  @for (e of d.events; track e.id) {
                    <li><span class="text-sf-muted">{{ date(e.at) }}</span> · {{ eventLabel[e.type] }}@if (e.note) { — {{ e.note }} }</li>
                  }
                </ol>
              </section>
            }

            <!-- Grafo de conhecimento -->
            @if (graph(); as g) {
              @if (g.skills.length) {
                <section>
                  <h3 class="section-title">No grafo</h3>
                  <div class="mt-2 flex flex-wrap gap-1">@for (s of g.skills; track s) { <span class="chip">{{ s }}</span> }</div>
                  @if (g.evidence.length) {
                    <div class="mt-3 text-xs text-sf-muted">Provas do Arsenal ligadas a este job</div>
                    <ul class="mt-1 space-y-1 text-sm">
                      @for (e of g.evidence; track e.id) {
                        <li><span class="text-violet-300">◆</span> {{ e.title }} <span class="text-xs text-sf-muted">por {{ e.via.join(', ') }}</span></li>
                      }
                    </ul>
                  } @else {
                    <p class="mt-2 text-xs text-amber-300">Nenhuma prova do Arsenal cobre estas skills: a proposta vai depender do plano, não de casos.</p>
                  }
                  @if (g.similar.length) {
                    <div class="mt-3 text-xs text-sf-muted">Batalhas parecidas</div>
                    <ul class="mt-1 space-y-1 text-sm">
                      @for (s of g.similar; track s.id) {
                        <li class="flex items-center gap-2">
                          <button type="button" class="min-w-0 truncate text-left hover:text-sf-accent" (click)="state.open(s.id)">{{ s.title }}</button>
                          <span class="ml-auto shrink-0 text-xs" [class]="s.status === 'ganho' ? 'text-emerald-300' : s.status === 'perdido' ? 'text-red-300' : 'text-sf-muted'">
                            {{ statusLabel[s.status] }} · {{ s.source }}</span>
                        </li>
                      }
                    </ul>
                  }
                </section>
              }
            }

            <!-- Descrição e notas -->
            <section>
              <h3 class="section-title">Descrição</h3>
              @if (it.llmSummary) { <p class="mt-2 whitespace-pre-line text-sm text-sf-text/90">{{ it.llmSummary }}</p> }
              <p class="mt-2 whitespace-pre-line text-sm text-sf-muted">{{ it.description || 'Sem descrição na listagem.' }}</p>
              <a [href]="it.url" target="_blank" rel="noopener" class="mt-2 inline-block text-xs text-sf-accent hover:underline">Abrir no site ↗</a>
            </section>
            <section>
              <h3 class="section-title">Notas</h3>
              <textarea class="input mt-2 h-20 w-full" placeholder="Contato, combinados, impressões…" [(ngModel)]="notes"
                        (blur)="saveNotes()"></textarea>
            </section>
          </div>
        } @else {
          <div class="p-6 text-sm text-sf-muted">{{ error() ?? 'Carregando…' }}</div>
        }
      </aside>
    }
  `,
})
export class ItemDrawer {
  protected readonly state = inject(AppState);
  private readonly api = inject(ApiService);
  private timer?: ReturnType<typeof setInterval>;

  protected readonly d = signal<Dossier | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly graph = signal<JobGraph | null>(null);
  protected readonly current = signal<Proposal | null>(null);
  protected readonly draftText = signal('');
  protected readonly draftPrice = signal('');
  protected readonly draftTimeline = signal('');
  protected readonly notes = signal('');
  protected readonly copied = signal(false);
  protected readonly busy = signal(false);
  protected readonly followupText = signal('');

  protected readonly flow = FLOW;
  protected readonly statusLabel = STATUS_LABEL;
  protected readonly stageLabel = STAGE_LABEL;
  protected readonly classStyle = CLASS_STYLE;
  protected readonly classHint = CLASS_HINT;
  protected readonly eventLabel = EVENT_LABEL;
  protected readonly trackEvents: EventType[] = ['visualizada', 'respondida', 'entrevista', 'ganho', 'perdido'];
  protected readonly score = effectiveScore;
  protected rel = relative;
  protected date = shortDate;

  protected readonly attacking = computed(() => {
    const a = this.d()?.attack;
    return !!a && !a.finishedAt;
  });
  protected readonly dirty = computed(() => {
    const p = this.current();
    return !!p && (p.text !== this.draftText() || (p.price ?? '') !== this.draftPrice() || (p.timeline ?? '') !== this.draftTimeline());
  });

  constructor() {
    effect(() => {
      const id = this.state.openItemId();
      this.d.set(null);
      this.error.set(null);
      this.followupText.set('');
      this.graph.set(null);
      if (id) {
        this.load(id);
        this.api.jobGraph(id).subscribe({ next: (g) => this.state.openItemId() === id && this.graph.set(g), error: () => undefined });
      }
    });
    inject(DestroyRef).onDestroy(() => this.stopTimer());
  }

  private load(id: string) {
    this.api.dossier(id).subscribe({
      next: (d) => {
        if (this.state.openItemId() !== id) return;
        const prevStage = this.d()?.attack?.stage;
        this.d.set(d);
        this.notes.set(d.item.notes ?? '');
        const keep = d.proposals.find((p) => p.id === this.current()?.id);
        if (!keep || prevStage !== d.attack?.stage) this.selectProposal(d.proposals.find((p) => p.status === 'enviada') ?? d.proposals.at(-1) ?? null);
        if (d.attack && !d.attack.finishedAt) this.startTimer(id);
        else {
          if (this.timer) this.state.bump();
          this.stopTimer();
        }
      },
      error: (e) => this.error.set(errMsg(e)),
    });
  }

  private startTimer(id: string) {
    this.timer ??= setInterval(() => this.load(id), 2500);
  }

  private stopTimer() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  close() {
    this.stopTimer();
    this.state.open(null);
  }

  protected selectProposal(p: Proposal | null) {
    this.current.set(p);
    this.draftText.set(p?.text ?? '');
    this.draftPrice.set(p?.price ?? '');
    this.draftTimeline.set(p?.timeline ?? '');
    this.copied.set(false);
  }

  protected attack(force = false) {
    const id = this.state.openItemId()!;
    this.error.set(null);
    this.api.attack(id, force).subscribe({
      next: () => {
        this.load(id);
        this.state.watchAttacks();
      },
      error: (e) => this.error.set(errMsg(e)),
    });
  }

  protected cancelAttack(jobId: number) {
    const id = this.state.openItemId()!;
    this.api.cancelAttack(jobId).subscribe({
      next: () => {
        this.load(id);
        this.state.watchAttacks();
      },
      error: (e) => this.error.set(errMsg(e)),
    });
  }

  protected setStatus(status: ItemStatus) {
    const id = this.state.openItemId()!;
    this.api.update(id, { status }).subscribe({
      next: () => {
        this.load(id);
        this.state.bump();
      },
      error: (e) => this.error.set(errMsg(e)),
    });
  }

  protected saveDraft(p: Proposal, after?: () => void) {
    this.api.updateProposal(p.id, { text: this.draftText(), price: this.draftPrice(), timeline: this.draftTimeline() }).subscribe({
      next: (u) => {
        this.current.set(u);
        this.d.update((d) => (d ? { ...d, proposals: d.proposals.map((x) => (x.id === u.id ? u : x)) } : d));
        after?.();
      },
      error: (e) => this.error.set(errMsg(e)),
    });
  }

  protected async copyAndOpen(p: Proposal) {
    if (this.dirty()) this.saveDraft(p);
    try {
      await navigator.clipboard.writeText(this.draftText());
      this.copied.set(true);
    } catch {
      this.error.set('O navegador bloqueou a área de transferência; selecione o texto e copie manualmente.');
    }
    window.open(this.d()!.item.url, '_blank', 'noopener');
  }

  protected markSent(p: Proposal) {
    const send = () =>
      this.api.markSent(p.id).subscribe({
        next: () => {
          this.load(p.itemId);
          this.state.bump();
        },
        error: (e) => this.error.set(errMsg(e)),
      });
    if (this.dirty()) this.saveDraft(p, send);
    else send();
  }

  protected addEvent(type: EventType) {
    const id = this.state.openItemId()!;
    this.api.addEvent(id, type).subscribe({
      next: () => {
        this.load(id);
        this.state.bump();
      },
      error: (e) => this.error.set(errMsg(e)),
    });
  }

  protected followup() {
    this.busy.set(true);
    this.api.followup(this.state.openItemId()!).subscribe({
      next: (r) => {
        this.followupText.set(r.mensagem);
        this.busy.set(false);
      },
      error: (e) => {
        this.error.set(errMsg(e));
        this.busy.set(false);
      },
    });
  }

  protected async copyFollowup() {
    await navigator.clipboard.writeText(this.followupText()).catch(() => undefined);
    window.open(this.d()!.item.url, '_blank', 'noopener');
  }

  protected saveNotes() {
    const d = this.d();
    if (!d || (d.item.notes ?? '') === this.notes()) return;
    this.api.update(d.item.id, { notes: this.notes() }).subscribe((it) => this.d.update((x) => (x ? { ...x, item: it } : x)));
  }
}
