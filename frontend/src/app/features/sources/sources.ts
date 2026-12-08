import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { ApiService } from '../../core/api.service';
import { SourceInfo } from '../../domain/types';
import { KIND_LABEL } from '../../domain/kinds';
import { AppState } from '../../core/app-state';
import { relative } from '../../shared/format';

@Component({
  selector: 'sf-sources',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl font-bold tracking-tight">Fontes monitoradas</h1>
        <p class="mt-1 text-sm text-sf-muted">
          Ligue, desligue ou troque termos de busca em <code class="text-sf-text">config/sources.json</code>.
          Suas skills e provas ficam na aba Arsenal. Freelas são coletados a cada 20 min; o resto, a cada 3 h.
        </p>
      </div>
      <div class="flex gap-2">
        <button type="button" class="btn" [disabled]="busy() !== null" (click)="rescore()">Recalcular notas</button>
        <button type="button" class="btn btn-primary" [disabled]="busy() !== null" (click)="collect()">
          {{ busy() === '*' ? 'Coletando…' : 'Coletar todas' }}
        </button>
      </div>
    </section>
    @if (msg()) { <p class="mt-3 text-sm text-sf-accent">{{ msg() }}</p> }

    <!-- Coleta assistida: sites que barram robôs -->
    @if (assisted().length) {
      <section class="card mt-5 p-4">
        <div class="flex flex-wrap items-start justify-between gap-4">
          <div class="max-w-2xl">
            <h2 class="font-semibold">Coleta assistida</h2>
            <p class="mt-1 text-sm text-sf-muted">
              Alguns sites barram robôs (Cloudflare). Nesses, você abre a listagem no seu navegador e clica no favorito:
              a página vem para cá e os jobs entram na esteira como os das outras fontes. Um clique por página, sem contornar nada.
            </p>
            <ol class="mt-2 list-decimal space-y-0.5 pl-5 text-sm text-sf-muted">
              <li>Arraste o botão ao lado para a barra de favoritos (<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>B</kbd> mostra a barra).</li>
              <li>Abra uma listagem abaixo e clique no favorito. Uma janelinha mostra os jobs lidos.</li>
            </ol>
          </div>
          <div class="flex flex-col items-start gap-2">
            <a [href]="bookmarklet()" class="btn btn-primary cursor-grab" title="Arraste para a barra de favoritos" (click)="$event.preventDefault(); hint()">⇢ Enviar ao searchFreela</a>
            <button type="button" class="text-xs text-sf-muted hover:text-sf-text" (click)="copyBookmarklet()">{{ copiedCode() ? '✓ código copiado' : 'ou copie o código do favorito' }}</button>
          </div>
        </div>
        <div class="mt-4 space-y-3">
          @for (s of assisted(); track s.id) {
            <div class="rounded-lg border border-sf-border p-3">
              <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                <b>{{ s.name }}</b>
                @if (s.assisted?.blockedSince) {
                  <span class="text-xs text-amber-300">automática bloqueada {{ rel(s.assisted?.blockedSince ?? undefined) }}</span>
                }
                <span class="text-xs text-sf-muted">
                  @if (s.assisted?.lastImport) { última assistida {{ rel(s.assisted?.lastImport ?? undefined) }} } @else { nunca enviada pelo favorito }
                </span>
              </div>
              <div class="mt-2 flex flex-wrap gap-2">
                @for (u of s.assisted!.urls; track u; let i = $index) {
                  <a [href]="u" target="_blank" rel="noopener" class="btn !py-1 text-xs">Abrir listagem {{ i + 1 }} ↗</a>
                }
              </div>
            </div>
          }
        </div>
      </section>
    }

    <div class="card mt-5 overflow-x-auto">
      <table class="w-full min-w-[720px] text-sm">
        <thead class="text-left text-xs text-sf-muted">
          <tr class="border-b border-sf-border">
            <th class="px-4 py-3 font-medium">Fonte</th>
            <th class="px-4 py-3 font-medium">Tipo</th>
            <th class="px-4 py-3 font-medium">Método</th>
            <th class="px-4 py-3 font-medium">Última coleta</th>
            <th class="px-4 py-3 font-medium text-right">Itens</th>
            <th class="px-4 py-3"></th>
          </tr>
        </thead>
        <tbody>
          @for (s of sources(); track s.id) {
            <tr class="border-b border-sf-border/60 last:border-0" [class.opacity-60]="!s.enabled">
              <td class="px-4 py-3">
                <a [href]="s.homepage" target="_blank" rel="noopener" class="font-medium hover:text-sf-accent">{{ s.name }}</a>
                @if (!s.enabled) { <div class="mt-0.5 max-w-sm text-xs text-sf-muted">Desativada. {{ s.disabledReason }}</div> }
              </td>
              <td class="px-4 py-3 text-sf-muted">{{ kindLabel[s.kind] }}</td>
              <td class="px-4 py-3 text-sf-muted">{{ s.method }}</td>
              <td class="px-4 py-3">
                @if (s.lastRun?.finishedAt) {
                  @if (s.lastRun?.ok) {
                    <span class="text-sf-accent">●</span> {{ rel(s.lastRun?.finishedAt) }}
                    <span class="text-xs text-sf-muted">· {{ s.lastRun?.found }} lidos, {{ s.lastRun?.newCount }} novos</span>
                  } @else {
                    <span class="text-red-400">●</span> {{ rel(s.lastRun?.finishedAt) }}
                    <div class="text-xs text-red-300">{{ s.lastRun?.error }}</div>
                  }
                } @else { <span class="text-sf-muted">—</span> }
              </td>
              <td class="px-4 py-3 text-right tabular-nums">{{ s.lastRun?.totalItems ?? 0 }}</td>
              <td class="px-4 py-3 text-right">
                <button type="button" class="btn !px-2 !py-1 text-xs" [disabled]="busy() !== null || !s.enabled" (click)="collect(s.id)">
                  {{ busy() === s.id ? '…' : 'Coletar' }}
                </button>
              </td>
            </tr>
          }
        </tbody>
      </table>
    </div>
  `,
})
export class Sources implements OnInit {
  private readonly api = inject(ApiService);
  private readonly state = inject(AppState);
  protected readonly sources = signal<SourceInfo[]>([]);
  protected readonly busy = signal<string | null>(null);
  protected readonly msg = signal('');
  protected readonly kindLabel = KIND_LABEL;
  protected rel = relative;
  private readonly sanitizer = inject(DomSanitizer);
  protected readonly assisted = computed(() => this.sources().filter((s) => s.assisted));
  protected readonly copiedCode = signal(false);

  /**
   * Favorito: abre /importar, espera o "pronto" e manda o HTML da página atual. Pede a página de novo pelo próprio
   * navegador (mesma origem, como um recarregar) porque o DOM vivo já perdeu o JSON que o servidor embute.
   */
  private readonly bookmarkletCode = computed(() => {
    const origin = JSON.stringify(window.location.origin);
    return `javascript:(function(){var P=${origin};var w=window.open(P+'/importar','sf_importar','width=560,height=600');` +
      `if(!w){alert('searchFreela: permita pop-ups neste site.');return;}var sent=false;` +
      `function send(h){if(sent)return;sent=true;w.postMessage({type:'sf-page',url:location.href,html:h},P);}` +
      `function go(){fetch(location.href,{credentials:'include'}).then(function(r){return r.text();})` +
      `.then(send,function(){send(document.documentElement.outerHTML);});}` +
      `window.addEventListener('message',function(e){if(e.origin===P&&e.data&&e.data.type==='sf-ready')go();});})();`;
  });
  protected readonly bookmarklet = computed(() => this.sanitizer.bypassSecurityTrustUrl(this.bookmarkletCode()));

  protected hint() {
    this.msg.set('Arraste o botão para a barra de favoritos; clicar aqui no painel não faz nada.');
  }

  protected async copyBookmarklet() {
    try {
      await navigator.clipboard.writeText(this.bookmarkletCode());
      this.copiedCode.set(true);
      this.msg.set('Código copiado: crie um favorito novo e cole no campo de URL.');
    } catch {
      this.msg.set('Não consegui copiar; arraste o botão para a barra de favoritos.');
    }
  }

  ngOnInit() {
    this.load();
  }

  load() {
    this.api.sources().subscribe((s) => this.sources.set(s));
  }

  collect(id?: string) {
    this.busy.set(id ?? '*');
    this.msg.set('');
    this.api.collect(id).subscribe({
      next: () => {
        this.busy.set(null);
        this.msg.set('Coleta iniciada. O indicador no topo mostra o andamento; recarregue esta tabela ao terminar.');
        this.state.refresh();
      },
      error: () => {
        this.busy.set(null);
        this.msg.set('A coleta falhou. Veja o terminal do backend.');
      },
    });
  }

  rescore() {
    this.busy.set('rescore');
    this.api.rescore().subscribe({
      next: () => {
        this.busy.set(null);
        this.msg.set('Notas recalculadas com o perfil atual.');
        this.state.bump();
      },
      error: () => {
        this.busy.set(null);
        this.msg.set('Falha ao recalcular. Veja o terminal do backend.');
      },
    });
  }
}
