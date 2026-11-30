import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="sticky top-0 z-10 border-b border-sf-border bg-sf-bg/90 backdrop-blur">
      <div class="mx-auto flex max-w-6xl items-center gap-4 px-4 py-3">
        <a routerLink="/" class="flex shrink-0 items-center gap-2 font-semibold tracking-tight">
          <span class="grid h-7 w-7 place-items-center rounded-md bg-sf-accent text-sm font-bold text-sf-bg">sF</span>
          searchFreela
        </a>
        <nav class="-mx-1 flex gap-1 overflow-x-auto text-sm">
          @for (l of links; track l.path) {
            <a [routerLink]="l.path" [routerLinkActiveOptions]="{ exact: l.path === '/' }" routerLinkActive="!bg-sf-raised !text-sf-text"
               class="whitespace-nowrap rounded-md px-3 py-1.5 text-sf-muted hover:text-sf-text">
              @if (l.dot) { <span class="mr-1.5 inline-block h-2 w-2 rounded-full" [class]="l.dot"></span> }{{ l.label }}
            </a>
          }
        </nav>
        <span class="ml-auto hidden shrink-0 text-xs text-sf-muted xl:block">Huppers Soluções Inteligentes</span>
      </div>
    </header>
    <main class="mx-auto max-w-6xl px-4 py-6">
      <router-outlet />
    </main>
  `,
})
export class App {
  protected readonly links = [
    { path: '/', label: 'Visão geral', dot: '' },
    { path: '/vagas', label: 'Vagas remotas', dot: 'bg-sf-vaga' },
    { path: '/freelas', label: 'Freelas', dot: 'bg-sf-freela' },
    { path: '/editais', label: 'Editais', dot: 'bg-sf-edital' },
    { path: '/fontes', label: 'Fontes', dot: '' },
  ];
}
