import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService, errMsg } from '../core/api.service';
import { AppState } from '../core/app-state';
import { CopilotStep } from '../domain/types';

interface Msg {
  role: 'user' | 'ai' | 'error';
  text: string;
  steps?: CopilotStep[];
}

const TOOL_LABEL: Record<string, string> = {
  buscar_jobs: 'buscou jobs', ver_job: 'abriu um job', grafo_do_job: 'consultou o grafo do job', mapa_do_terreno: 'leu o mapa do terreno',
  nichos: 'leu os nichos', funil: 'leu o funil', pendencias: 'viu as pendências', atacar_job: 'atacou um job',
};

const SUGGESTIONS = ['O que eu ataco hoje?', 'Qual é o meu melhor nicho e por quê?', 'Quais propostas estão prontas para enviar?'];

/** Copiloto: conversa com o agente ReAct (LangGraph) que usa as ferramentas do searchFreela. */
@Component({
  selector: 'sf-copilot',
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (!open()) {
      <button type="button" (click)="toggle()"
              class="fixed bottom-5 right-5 z-20 flex items-center gap-2 rounded-full border border-violet-400/40 bg-sf-surface px-4 py-2.5 text-sm font-medium shadow-xl hover:border-violet-300">
        <span class="text-violet-300">✦</span> Copiloto
      </button>
    } @else {
      <section class="fixed bottom-5 right-5 z-20 flex h-[min(620px,80vh)] w-[min(420px,calc(100vw-2.5rem))] flex-col rounded-xl border border-sf-border bg-sf-bg shadow-2xl"
               role="dialog" aria-label="Copiloto">
        <header class="flex items-center gap-2 border-b border-sf-border px-4 py-2.5">
          <span class="text-violet-300">✦</span>
          <span class="text-sm font-semibold">Copiloto</span>
          <span class="text-xs text-sf-muted">LangGraph · ferramentas do radar</span>
          <button type="button" class="ml-auto text-xs text-sf-muted hover:text-sf-text" title="Nova conversa" (click)="reset()">limpar</button>
          <button type="button" class="btn !px-2 !py-0.5" title="Fechar" (click)="toggle()">✕</button>
        </header>

        <div #scroller class="flex-1 space-y-3 overflow-y-auto p-4 text-sm">
          @if (!configured()) {
            <p class="rounded-lg border border-amber-400/30 bg-amber-400/5 p-3 text-amber-200">
              Sem motor de IA. Coloque OPENROUTER_API_KEY (gratuita) ou OLLAMA_MODEL no backend/.env e reinicie a API.
            </p>
          }
          @if (!msgs().length) {
            <p class="text-sf-muted">Pergunte sobre seus jobs, nichos e propostas. O copiloto consulta o banco e o grafo antes de responder e nunca envia nada por você.</p>
            <div class="flex flex-col items-start gap-1.5">
              @for (s of suggestions; track s) {
                <button type="button" class="rounded-lg border border-sf-border px-2.5 py-1.5 text-left text-xs hover:border-violet-300" (click)="send(s)">{{ s }}</button>
              }
            </div>
          }
          @for (m of msgs(); track $index) {
            @if (m.role === 'user') {
              <div class="ml-8 rounded-lg bg-sf-raised px-3 py-2">{{ m.text }}</div>
            } @else if (m.role === 'error') {
              <div class="rounded-lg border border-red-400/30 bg-red-400/10 px-3 py-2 text-red-300">{{ m.text }}</div>
            } @else {
              <div>
                @if (m.steps?.length) {
                  <details class="mb-1.5 text-xs text-sf-muted">
                    <summary class="cursor-pointer select-none">{{ m.steps!.length }} consulta(s): {{ stepSummary(m.steps!) }}</summary>
                    <ul class="mt-1 space-y-1">
                      @for (s of m.steps; track $index) {
                        <li class="rounded border border-sf-border p-1.5"><span class="font-mono text-violet-300">{{ s.tool }}</span>
                          <span class="font-mono"> {{ args(s) }}</span>
                          @if (s.result) { <pre class="mt-1 max-h-24 overflow-auto whitespace-pre-wrap text-[11px]">{{ s.result }}</pre> }
                        </li>
                      }
                    </ul>
                  </details>
                }
                <div class="whitespace-pre-line leading-relaxed">{{ m.text }}</div>
              </div>
            }
          }
          @if (busy()) {
            <div class="flex items-center gap-2 text-xs text-sf-muted"><span class="h-2 w-2 animate-pulse rounded-full bg-violet-300"></span>pensando e consultando ferramentas…</div>
          }
        </div>

        <form class="flex gap-2 border-t border-sf-border p-3" (submit)="$event.preventDefault(); send(input())">
          <input class="input flex-1" placeholder="Ex.: quais jobs de IA têm pouca concorrência?" [ngModel]="input()" (ngModelChange)="input.set($event)"
                 name="q" [disabled]="busy()" autocomplete="off" />
          <button type="submit" class="btn btn-primary" [disabled]="busy() || !input().trim()">Enviar</button>
        </form>
      </section>
    }
  `,
})
export class Copilot {
  private readonly api = inject(ApiService);
  private readonly state = inject(AppState);
  private readonly scroller = viewChild<ElementRef<HTMLElement>>('scroller');
  protected readonly suggestions = SUGGESTIONS;

  protected readonly open = signal(false);
  protected readonly busy = signal(false);
  protected readonly input = signal('');
  protected readonly msgs = signal<Msg[]>([]);
  private threadId = sessionStorage.getItem('sf-copilot-thread') ?? undefined;
  protected readonly configured = computed(() => this.state.stats()?.llm?.configured ?? true);

  protected toggle() {
    this.open.update((v) => !v);
  }

  protected reset() {
    this.msgs.set([]);
    this.threadId = undefined;
    sessionStorage.removeItem('sf-copilot-thread');
  }

  protected send(text: string) {
    const q = text.trim();
    if (!q || this.busy()) return;
    this.input.set('');
    this.msgs.update((m) => [...m, { role: 'user', text: q }]);
    this.busy.set(true);
    this.scroll();
    this.api.copilot(q, this.threadId).subscribe({
      next: (r) => {
        this.threadId = r.threadId;
        sessionStorage.setItem('sf-copilot-thread', r.threadId);
        this.msgs.update((m) => [...m, { role: 'ai', text: r.reply, steps: r.steps }]);
        this.busy.set(false);
        if (r.steps.some((s) => s.tool === 'atacar_job')) this.state.bump();
        this.state.refresh();
        this.scroll();
      },
      error: (e) => {
        this.msgs.update((m) => [...m, { role: 'error', text: errMsg(e) }]);
        this.busy.set(false);
        this.scroll();
      },
    });
  }

  protected stepSummary(steps: CopilotStep[]) {
    return [...new Set(steps.map((s) => TOOL_LABEL[s.tool] ?? s.tool))].join(', ');
  }

  protected args(s: CopilotStep) {
    const a = JSON.stringify(s.args);
    return a === '{}' ? '' : a;
  }

  private scroll() {
    setTimeout(() => {
      const el = this.scroller()?.nativeElement;
      if (el) el.scrollTop = el.scrollHeight;
    });
  }
}
