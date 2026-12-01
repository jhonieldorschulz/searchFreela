import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { CLASS_HINT, CLASS_STYLE, KIND_TEXT, STATUS_LABEL, effectiveScore } from '../domain/kinds';
import { Item } from '../domain/types';
import { daysLeft, relative } from './format';

/** Linha compacta: o essencial para decidir em 3 segundos. O detalhe fica no painel lateral. */
@Component({
  selector: 'sf-item-row',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    @let it = item();
    <div class="group flex items-center gap-3 rounded-lg border px-3 py-2.5 transition"
         [class]="selected() ? 'border-sf-accent/60 bg-sf-raised' : 'border-transparent hover:border-sf-border hover:bg-sf-surface'">
      <button type="button" (click)="open.emit()" [title]="hint()"
              class="grid h-9 w-11 shrink-0 place-items-center rounded-md text-xs font-bold tabular-nums leading-none"
              [class]="classStyle()">
        <span>{{ it.classe }}<span class="block text-[10px] font-medium opacity-80">{{ score() }}</span></span>
      </button>

      <button type="button" class="min-w-0 flex-1 text-left" (click)="open.emit()">
        <div class="truncate text-sm font-medium group-hover:text-sf-accent">{{ it.title }}</div>
        <div class="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-sf-muted">
          <span [class]="kindText()">{{ it.sourceName }}</span>
          <span>· {{ rel(it.publishedAt ?? it.firstSeenAt) }}</span>
          @if (it.bids !== undefined) {
            <span [class.text-amber-300]="it.bids > 25">· {{ it.bids }} propostas</span>
          }
          @if (it.budget) { <span class="text-sf-text/80">· {{ it.budget }}</span> }
          @if (left() !== null && left()! >= 0 && left()! <= 10) { <span class="text-amber-300">· {{ left() }}d p/ prazo</span> }
          @if (showStatus() && it.status !== 'novo') { <span>· {{ statusLabel[it.status] }}</span> }
        </div>
      </button>

      @if (it.hasDraft) {
        <span class="hidden shrink-0 rounded bg-violet-400/15 px-2 py-0.5 text-xs font-medium text-violet-300 sm:inline">✍ proposta pronta</span>
      }
      @if (actions()) {
        <div class="flex shrink-0 gap-1 opacity-70 group-hover:opacity-100">
          <button type="button" class="btn !px-2 !py-1 text-xs" title="Atacar: prepara análise e propostas (A)" (click)="attack.emit()">⚔ Atacar</button>
          <button type="button" class="btn !px-2 !py-1 text-xs text-sf-muted" title="Descartar (X)" (click)="discard.emit()">✕</button>
        </div>
      }
    </div>
  `,
})
export class ItemRow {
  readonly item = input.required<Item>();
  readonly selected = input(false);
  readonly actions = input(true);
  readonly showStatus = input(false);
  readonly open = output<void>();
  readonly attack = output<void>();
  readonly discard = output<void>();

  protected readonly statusLabel = STATUS_LABEL;
  protected readonly score = computed(() => effectiveScore(this.item()));
  protected readonly classStyle = computed(() => CLASS_STYLE[this.item().classe]);
  protected readonly hint = computed(() => {
    const i = this.item();
    return `${CLASS_HINT[i.classe]} · palavras-chave ${i.score}${i.llmScore !== undefined ? ` · IA ${i.llmScore}` : ''}`;
  });
  protected readonly kindText = computed(() => KIND_TEXT[this.item().kind]);
  protected readonly left = computed(() => daysLeft(this.item().deadline));
  protected rel = relative;
}
