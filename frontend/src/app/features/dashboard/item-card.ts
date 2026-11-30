import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { Item, ItemStatus, STATUS_LABEL, effectiveScore } from '../../domain/types';
import { daysLeft, relative, shortDate } from '../../shared/format';

@Component({
  selector: 'sf-item-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let it = item();
    <article class="card p-4 transition hover:border-sf-muted/60" [class.opacity-50]="it.status === 'descartado'">
      <div class="flex items-start gap-3">
        <div class="grid h-11 w-11 shrink-0 place-items-center rounded-lg text-sm font-bold tabular-nums"
             [class]="scoreClass()" [title]="scoreTitle()">
          {{ score() }}
        </div>
        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-sf-muted">
            <span class="font-medium" [class]="kindColor()">{{ it.sourceName }}</span>
            @if (it.company && it.company !== it.sourceName) { <span>· {{ it.company }}</span> }
            <span>· visto {{ rel(it.firstSeenAt) }}</span>
            @if (it.status === 'novo' && isFresh()) {
              <span class="rounded bg-sf-accent/15 px-1.5 py-0.5 font-medium text-sf-accent">novo</span>
            }
            @if (it.llmScore !== undefined) {
              <span class="rounded bg-violet-400/15 px-1.5 py-0.5 font-medium text-violet-300">avaliado por IA</span>
            }
          </div>
          <a [href]="it.url" target="_blank" rel="noopener"
             class="mt-1 block text-[15px] font-semibold leading-snug hover:text-sf-accent hover:underline">
            {{ it.title }}
          </a>
          <div class="mt-2 flex flex-wrap gap-1.5">
            @if (it.budget) { <span class="chip !text-sf-text">💰 {{ it.budget }}</span> }
            @if (it.contract) { <span class="chip">{{ it.contract }}</span> }
            @if (it.location) { <span class="chip">📍 {{ it.location }}</span> }
            @if (it.deadline) {
              <span class="chip" [class.!text-amber-300]="(left() ?? 99) <= 10 && (left() ?? 0) >= 0"
                    [class.!text-red-400]="(left() ?? 0) < 0">
                ⏳ {{ date(it.deadline) }} @if (left() !== null && left()! >= 0) { ({{ left() }}d) }
              </span>
            }
            @for (t of it.tags.slice(0, 6); track t) { <span class="chip">{{ t }}</span> }
          </div>

          @if (it.llmSummary) {
            <p class="mt-3 whitespace-pre-line rounded-lg border border-violet-400/20 bg-violet-400/5 p-3 text-sm text-sf-text/90">{{ it.llmSummary }}</p>
          }

          @if (open()) {
            @if (it.description) { <p class="mt-3 whitespace-pre-line text-sm text-sf-muted">{{ it.description }}</p> }
            @if (it.scoreReasons.length) {
              <ul class="mt-3 space-y-0.5 text-xs text-sf-muted">
                @for (r of it.scoreReasons; track r) { <li>• {{ r }}</li> }
              </ul>
            }
          }

          <div class="mt-3 flex flex-wrap items-center gap-2">
            <div class="grid w-full grid-cols-4 overflow-hidden rounded-lg border border-sf-border text-xs sm:inline-grid sm:w-auto">
              @for (s of statuses; track s) {
                <button type="button" (click)="statusChange.emit(s)"
                        class="truncate px-2 py-1 transition hover:bg-sf-raised sm:px-2.5"
                        [class]="it.status === s ? activeStatus[s] : 'text-sf-muted'">
                  {{ label[s] }}
                </button>
              }
            </div>
            @if (it.description || it.scoreReasons.length) {
              <button type="button" class="text-xs text-sf-muted hover:text-sf-text" (click)="open.set(!open())">
                {{ open() ? 'menos' : 'detalhes' }}
              </button>
            }
            @if (llmEnabled() && it.llmScore === undefined) {
              <button type="button" class="text-xs text-violet-300 hover:underline disabled:opacity-50"
                      [disabled]="evaluating()" (click)="evaluate.emit()">
                {{ evaluating() ? 'avaliando…' : 'avaliar com IA' }}
              </button>
            }
            <a [href]="it.url" target="_blank" rel="noopener" class="ml-auto text-xs text-sf-accent hover:underline">abrir no site ↗</a>
          </div>
        </div>
      </div>
    </article>
  `,
})
export class ItemCard {
  readonly item = input.required<Item>();
  readonly llmEnabled = input(false);
  readonly evaluating = input(false);
  readonly statusChange = output<ItemStatus>();
  readonly evaluate = output<void>();

  protected readonly open = signal(false);
  protected readonly statuses: ItemStatus[] = ['novo', 'interessa', 'candidatado', 'descartado'];
  protected readonly label = STATUS_LABEL;
  protected readonly activeStatus: Record<ItemStatus, string> = {
    novo: 'bg-sf-raised text-sf-text',
    interessa: 'bg-sky-400/20 text-sky-300',
    candidatado: 'bg-sf-accent/20 text-sf-accent',
    descartado: 'bg-red-400/15 text-red-300',
  };

  protected readonly score = computed(() => effectiveScore(this.item()));
  protected readonly left = computed(() => daysLeft(this.item().deadline));
  protected readonly isFresh = computed(() => Date.now() - new Date(this.item().firstSeenAt).getTime() < 86400000);
  protected readonly kindColor = computed(
    () => ({ freela: 'text-sf-freela', vaga: 'text-sf-vaga', edital: 'text-sf-edital' })[this.item().kind],
  );
  protected readonly scoreClass = computed(() => {
    const s = this.score();
    if (s >= 70) return 'bg-sf-accent/20 text-sf-accent';
    if (s >= 45) return 'bg-amber-400/15 text-amber-300';
    return 'bg-sf-raised text-sf-muted';
  });
  protected readonly scoreTitle = computed(() => {
    const i = this.item();
    const base = `Nota por palavras-chave: ${i.score}`;
    return i.llmScore !== undefined ? `Nota da IA: ${i.llmScore} · ${base}` : base;
  });

  protected rel = relative;
  protected date = shortDate;
}
