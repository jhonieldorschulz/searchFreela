import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="sticky top-0 z-10 border-b border-sf-border bg-sf-bg/90 backdrop-blur">
      <div class="mx-auto flex max-w-6xl items-center gap-6 px-4 py-3">
        <a routerLink="/" class="flex items-center gap-2 font-semibold tracking-tight">
          <span class="grid h-7 w-7 place-items-center rounded-md bg-sf-accent text-sm font-bold text-sf-bg">sF</span>
          searchFreela
        </a>
        <nav class="flex flex-wrap gap-1 text-sm">
          <a routerLink="/" [routerLinkActiveOptions]="{ exact: true }" routerLinkActive="!bg-sf-raised !text-sf-text"
             class="rounded-md px-3 py-1.5 text-sf-muted hover:text-sf-text">Painel</a>
          <a routerLink="/vagas" routerLinkActive="!bg-sf-raised !text-sf-text"
             class="rounded-md px-3 py-1.5 text-sf-vaga/80 hover:text-sf-vaga">Vagas remotas</a>
          <a routerLink="/editais" routerLinkActive="!bg-sf-raised !text-sf-text"
             class="rounded-md px-3 py-1.5 text-sf-edital/80 hover:text-sf-edital">Editais</a>
          <a routerLink="/freelas" routerLinkActive="!bg-sf-raised !text-sf-text"
             class="rounded-md px-3 py-1.5 text-sf-freela/80 hover:text-sf-freela">Jobs freelance</a>
          <a routerLink="/fontes" routerLinkActive="!bg-sf-raised !text-sf-text"
             class="rounded-md px-3 py-1.5 text-sf-muted hover:text-sf-text">Fontes</a>
        </nav>
        <span class="ml-auto hidden text-xs text-sf-muted sm:block">Huppers Soluções Inteligentes</span>
      </div>
    </header>
    <main class="mx-auto max-w-6xl px-4 py-6">
      <router-outlet />
    </main>
  `,
})
export class App {}
