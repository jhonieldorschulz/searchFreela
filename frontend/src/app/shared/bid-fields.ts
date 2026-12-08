import { ChangeDetectionStrategy, Component, input, signal } from '@angular/core';
import { Proposal } from '../domain/types';

/**
 * Lance e prazo prontos para os campos da plataforma. Copia só os dígitos ("25000"): com o navegador em
 * pt-BR, "25,000" vira 25,00 no campo do Freelancer.com.
 */
@Component({
  selector: 'sf-bid-fields',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (proposal().bid; as b) {
      <div class="flex flex-wrap items-center gap-2 text-sm">
        <button type="button" class="inline-flex items-center gap-2 rounded-lg border border-sf-border bg-sf-raised px-2.5 py-1.5 hover:border-sf-accent"
                title="Copia só o número, para colar no campo de lance" (click)="copy('amount', b.amount)">
          <span class="text-xs text-sf-muted">Lance</span>
          <span class="font-semibold tabular-nums">{{ b.currency }} {{ b.amount }}@if (b.hourly) {<span class="text-xs font-normal text-sf-muted">/h</span>}</span>
          <span class="text-xs" [class]="copied() === 'amount' ? 'text-sf-accent' : 'text-sf-muted'">{{ copied() === 'amount' ? '✓' : '⧉' }}</span>
        </button>
        @if (b.days) {
          <button type="button" class="inline-flex items-center gap-2 rounded-lg border border-sf-border bg-sf-raised px-2.5 py-1.5 hover:border-sf-accent"
                  title="Copia só o número de dias" (click)="copy('days', b.days)">
            <span class="text-xs text-sf-muted">Prazo</span>
            <span class="font-semibold tabular-nums">{{ b.days }} dias</span>
            <span class="text-xs" [class]="copied() === 'days' ? 'text-sf-accent' : 'text-sf-muted'">{{ copied() === 'days' ? '✓' : '⧉' }}</span>
          </button>
        }
        @if (budget()) { <span class="text-xs text-sf-muted">faixa do cliente: {{ budget() }}</span> }
      </div>
      @if (b.adjusted) { <p class="mt-1 text-xs text-amber-300/90">{{ b.adjusted }}</p> }
    }
  `,
})
export class BidFields {
  readonly proposal = input.required<Proposal>();
  readonly budget = input<string | undefined>();
  protected readonly copied = signal<'amount' | 'days' | null>(null);

  protected async copy(which: 'amount' | 'days', value: number) {
    try {
      await navigator.clipboard.writeText(String(value));
      this.copied.set(which);
      setTimeout(() => this.copied() === which && this.copied.set(null), 2500);
    } catch {
      this.copied.set(null);
    }
  }
}
