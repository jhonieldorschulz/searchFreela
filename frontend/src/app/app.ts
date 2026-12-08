import { ChangeDetectionStrategy, Component, OnInit, computed, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AppState } from './core/app-state';
import { ItemDrawer } from './shared/item-drawer';
import { Copilot } from './shared/copilot';
import { relative } from './shared/format';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, ItemDrawer, Copilot],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="sticky top-0 z-20 border-b border-sf-border bg-sf-bg/90 backdrop-blur">
      <div class="mx-auto flex max-w-6xl items-center gap-5 px-4 py-3">
        <a routerLink="/" class="flex items-center gap-2 font-semibold tracking-tight">
          <span class="grid h-7 w-7 place-items-center rounded-md bg-sf-accent text-sm font-bold text-sf-bg">sF</span>
          <span class="hidden sm:inline">searchFreela</span>
        </a>
        <nav class="flex gap-1 text-sm">
          @for (l of links; track l.path) {
            <a [routerLink]="l.path" [routerLinkActiveOptions]="{ exact: l.path === '/' }" routerLinkActive="!bg-sf-raised !text-sf-text"
               class="relative rounded-md px-3 py-1.5 text-sf-muted hover:text-sf-text">
              {{ l.label }}
              @if (l.path === '/esteira' && state.attacksActive()) {
                <span class="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 animate-pulse place-items-center rounded-full bg-violet-400 px-1 text-[10px] font-bold text-sf-bg"
                      [title]="state.attacksActive() + ' job(s) na esteira'">{{ state.attacksActive() }}</span>
              }
              @if (l.path === '/' && badge()) {
                <span class="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-sf-accent px-1 text-[10px] font-bold text-sf-bg">{{ badge() }}</span>
              }
            </a>
          }
        </nav>

        <!-- Indicador único de coleta -->
        <div class="ml-auto flex items-center gap-3 text-xs text-sf-muted">
          @if (state.apiDown()) {
            <span class="text-red-300">● API fora do ar</span>
          } @else if (state.running()) {
            <span class="flex items-center gap-1.5"><span class="h-2 w-2 animate-pulse rounded-full bg-sf-accent"></span>Coletando…</span>
          } @else {
            <button type="button" class="hidden items-center gap-1.5 hover:text-sf-text md:flex" title="Coletar agora" (click)="state.collect()">
              <span [class]="failed() ? 'text-amber-300' : 'text-sf-accent'">●</span>
              {{ lastRun() ? 'coletado ' + lastRun() : 'nunca coletado' }}@if (failed()) { · {{ failed() }} fonte(s) com erro }
              <span class="text-sf-text">↻</span>
            </button>
          }
          @if (llm(); as l) {
            <span class="hidden items-center gap-1.5 lg:flex" [title]="llmTitle()">
              <span [class]="l.configured ? 'text-violet-300' : 'text-sf-muted'">✦</span>
              @if (l.configured) {
                {{ l.provider }}@if (l.dailyLimit) { · <span class="tabular-nums" [class.text-amber-300]="(l.remaining ?? 99) < 8">{{ l.usedToday }}/{{ l.dailyLimit }}</span> }
              } @else { IA desligada }
            </span>
          }
          <a routerLink="/fontes" routerLinkActive="!text-sf-text" title="Fontes monitoradas" class="rounded-md p-1 text-base hover:text-sf-text">⚙</a>
        </div>
      </div>
    </header>
    <main class="mx-auto max-w-6xl px-4 py-6">
      <router-outlet />
    </main>
    <sf-item-drawer />
    <sf-copilot />
  `,
})
export class App implements OnInit {
  protected readonly state = inject(AppState);
  protected readonly links = [
    { path: '/', label: 'Hoje' },
    { path: '/esteira', label: 'Esteira' },
    { path: '/pipeline', label: 'Pipeline' },
    { path: '/explorar', label: 'Explorar' },
    { path: '/terreno', label: 'Terreno' },
    { path: '/arsenal', label: 'Arsenal' },
  ];
  protected readonly lastRun = computed(() => relative(this.state.stats()?.lastRun?.finishedAt));
  protected readonly failed = computed(() => this.state.stats()?.lastRun?.sources.filter((s) => !s.ok).length ?? 0);
  protected readonly llm = computed(() => this.state.stats()?.llm ?? null);
  protected readonly llmTitle = computed(() => {
    const l = this.llm();
    if (!l?.configured) return 'Nenhum motor de IA: defina OPENROUTER_API_KEY ou OLLAMA_MODEL no backend/.env';
    const cota = l.dailyLimit ? `Cota de hoje: ${l.usedToday} de ${l.dailyLimit} requisições.` : 'Sem limite diário.';
    return `Motor: ${l.provider} · ${l.models.writer.join(', ')}. ${cota} Triagem por IA: ${l.triageEnabled ? 'ligada' : 'pausada (cota reservada para propostas)'}.`;
  });
  protected readonly badge = computed(() => {
    const s = this.state.stats();
    return s ? (s.funnel?.drafts ?? 0) + (s.followupsDue ?? 0) : 0;
  });

  ngOnInit() {
    this.state.refresh();
    this.state.watchAttacks();
  }
}
