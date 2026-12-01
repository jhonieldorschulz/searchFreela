import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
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
