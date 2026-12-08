import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService, errMsg } from '../../core/api.service';
import { AppState } from '../../core/app-state';
import { CLASS_STYLE } from '../../domain/kinds';
import { ImportResult } from '../../domain/types';

/** Mensagem que o favorito "Enviar ao searchFreela" manda da aba do site para esta janela. */
interface PageMessage {
  type: 'sf-page';
  url: string;
  html: string;
}

/**
 * Receptor da coleta assistida. O favorito abre esta página numa janelinha, espera o "pronto" e entrega o HTML da
 * listagem que você está vendo. Daqui vai para POST /api/sources/import (mesmo parser e mesma esteira da coleta).
 * Usa postMessage em vez de o favorito chamar a API direto: evita CORS e o bloqueio de rede privada do Chrome.
 */
@Component({
  selector: 'sf-importer',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="mx-auto max-w-lg">
      <h1 class="text-xl font-bold tracking-tight">Coleta assistida</h1>
      @switch (phase()) {
        @case ('esperando') {
          <p class="mt-3 flex items-center gap-2 text-sm text-sf-muted">
            <span class="h-2 w-2 animate-pulse rounded-full bg-sf-accent"></span> Esperando a página do site…
          </p>
          @if (!hasOpener) {
            <p class="mt-3 text-sm text-sf-muted">
              Esta janela é aberta pelo favorito "Enviar ao searchFreela". Veja como instalar em
              <a routerLink="/fontes" class="text-sf-accent hover:underline">Fontes</a>.
            </p>
          }
        }
        @case ('enviando') {
          <p class="mt-3 flex items-center gap-2 text-sm text-sf-muted">
            <span class="h-2 w-2 animate-pulse rounded-full bg-violet-400"></span> Lendo os jobs de {{ host() }}…
          </p>
        }
        @case ('pronto') {
          @if (result(); as r) {
            <div class="card mt-3 p-4">
              <p class="text-sm"><b class="text-sf-accent">{{ r.found }}</b> jobs lidos no {{ r.name }}, <b>{{ r.newCount }}</b> novos.</p>
              @if (r.top.length) {
                <ul class="mt-3 space-y-1">
                  @for (t of r.top; track t.id) {
                    <li class="flex items-center gap-2 text-sm">
                      <span class="grid h-5 w-8 shrink-0 place-items-center rounded text-[10px] font-bold" [class]="classStyle[t.classe]">{{ t.classe }} {{ t.score }}</span>
                      <span class="truncate">{{ t.title }}</span>
                    </li>
                  }
                </ul>
              } @else {
                <p class="mt-2 text-xs text-sf-muted">Nada novo desde a última vez. Abra a página 2 da listagem e clique no favorito de novo.</p>
              }
              <p class="mt-3 text-xs text-sf-muted">A triagem por IA e a esteira automática seguem em segundo plano.</p>
            </div>
            <div class="mt-3 flex gap-2">
              <a routerLink="/esteira" class="btn btn-primary">Ver na Esteira</a>
              <button type="button" class="btn" (click)="close()">Fechar janela</button>
            </div>
          }
        }
        @case ('erro') {
          <div class="mt-3 rounded-lg border border-red-400/30 bg-red-400/10 p-3 text-sm text-red-300">{{ error() }}</div>
          <button type="button" class="btn mt-3" (click)="close()">Fechar janela</button>
        }
      }
    </section>
  `,
})
export class Importer implements OnInit {
  private readonly api = inject(ApiService);
  private readonly state = inject(AppState);
  protected readonly classStyle = CLASS_STYLE;
  protected readonly hasOpener = !!window.opener;
  protected readonly phase = signal<'esperando' | 'enviando' | 'pronto' | 'erro'>('esperando');
  protected readonly result = signal<ImportResult | null>(null);
  protected readonly error = signal('');
  protected readonly host = signal('');
  private handled = false;

  private readonly onMessage = (e: MessageEvent) => {
    const d = e.data as Partial<PageMessage> | null;
    if (this.handled || !d || d.type !== 'sf-page' || typeof d.url !== 'string' || typeof d.html !== 'string') return;
    // só aceita a página da própria aba que mandou (a API ainda confere se o site tem coleta assistida)
    let pageHost = '';
    try {
      const page = new URL(d.url);
      pageHost = page.hostname;
      if (new URL(e.origin).hostname !== pageHost || page.protocol !== 'https:') return;
    } catch {
      return;
    }
    this.handled = true;
    this.host.set(pageHost);
    this.phase.set('enviando');
    this.api.importPage(d.url, d.html).subscribe({
      next: (r) => {
        this.result.set(r);
        this.phase.set('pronto');
        this.state.bump();
        this.state.watchAttacks();
      },
      error: (err) => {
        this.error.set(errMsg(err, 'Não consegui importar a página.'));
        this.phase.set('erro');
      },
    });
  };

  constructor() {
    window.addEventListener('message', this.onMessage);
    inject(DestroyRef).onDestroy(() => window.removeEventListener('message', this.onMessage));
  }

  ngOnInit() {
    // avisa a aba do site que pode mandar a página (o favorito espera este sinal)
    window.opener?.postMessage({ type: 'sf-ready' }, '*');
  }

  protected close() {
    window.close();
  }
}
