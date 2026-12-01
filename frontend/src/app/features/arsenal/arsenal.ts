import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService, errMsg } from '../../core/api.service';
import { AppState } from '../../core/app-state';
import { Evidence, Gap, Profile, ProfileAudit } from '../../domain/types';

type Tab = 'provas' | 'lacunas' | 'perfil';
const EMPTY: Partial<Evidence> = { title: '', type: 'projeto', stack: [], links: [], public: true };
const PLATFORMS = [
  { id: 'workana', label: 'Workana' },
  { id: '99freelas', label: '99Freelas' },
  { id: 'upwork', label: 'Upwork' },
  { id: 'freelancer', label: 'Freelancer.com' },
];

/** "Conhece a ti mesmo": provas reais de competência, o que o mercado pede e o perfil por plataforma. */
@Component({
  selector: 'sf-arsenal',
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl font-bold tracking-tight">Arsenal</h1>
        <p class="mt-1 text-sm text-sf-muted">Os agentes só citam nas propostas o que está aqui. Prova real vence promessa.</p>
      </div>
      <div class="flex gap-1 rounded-lg border border-sf-border p-1 text-sm">
        @for (t of tabs; track t.id) {
          <button type="button" class="rounded-md px-3 py-1" [class]="tab() === t.id ? 'bg-sf-raised text-sf-text' : 'text-sf-muted hover:text-sf-text'"
                  (click)="setTab(t.id)">{{ t.label }}</button>
        }
      </div>
    </section>

    @if (msg()) { <div class="mt-4 rounded-lg border border-sf-border bg-sf-surface p-3 text-sm">{{ msg() }}</div> }

    <!-- ===== Provas ===== -->
    @if (tab() === 'provas') {
      <div class="mt-5 grid gap-6 lg:grid-cols-[1fr_380px]">
        <section class="space-y-2">
          <div class="flex items-center justify-between">
            <h2 class="section-title">{{ evidence().length }} prova(s) de competência</h2>
            <div class="flex gap-2 text-xs">
              <a href="/api/portfolio.html" target="_blank" class="text-sf-accent hover:underline">Ver portfólio ↗</a>
              <a href="/api/portfolio.html?lang=en" target="_blank" class="text-sf-accent hover:underline">EN ↗</a>
            </div>
          </div>
          @for (e of evidence(); track e.id) {
            <button type="button" class="card block w-full p-3 text-left hover:border-sf-muted" [class.!border-sf-accent]="form().id === e.id"
                    (click)="edit(e)">
              <div class="flex items-center gap-2">
                <span class="font-medium">{{ e.title }}</span>
                <span class="chip">{{ e.type }}</span>
                @if (!e.public) { <span class="chip">privado</span> }
                <span class="ml-auto text-xs" [class]="completeness(e) < 3 ? 'text-amber-300' : 'text-sf-accent'">
                  {{ completeness(e) < 3 ? 'incompleta' : 'completa' }}
                </span>
              </div>
              @if (e.solution) { <p class="mt-1 line-clamp-2 text-sm text-sf-muted">{{ e.solution }}</p> }
              <div class="mt-1 flex flex-wrap gap-1">@for (s of e.stack.slice(0, 8); track s) { <span class="chip">{{ s }}</span> }</div>
            </button>
          } @empty { <p class="text-sm text-sf-muted">Nenhuma prova ainda. Use o entrevistador ao lado.</p> }
        </section>

        <aside class="space-y-4">
          <!-- Entrevistador -->
          <section class="card p-4">
            <h2 class="section-title">Entrevistador</h2>
            <p class="mt-1 text-xs text-sf-muted">Escreva do seu jeito sobre um trabalho real (cliente, problema, o que fez, resultado). A IA organiza e pergunta o que falta. Nada é inventado.</p>
            <textarea class="input mt-2 h-28 w-full" [(ngModel)]="notes"
                      placeholder="Ex.: em 2021 integrei o ERP Sankhya de uma distribuidora com a VTEX; pedidos caíam no ERP sozinhos…"></textarea>
            <button type="button" class="btn mt-2 w-full justify-center" [disabled]="busy() || !notes().trim() || !state.llmEnabled()" (click)="interview()">
              {{ busy() ? 'Organizando…' : 'Transformar em estudo de caso' }}
            </button>
            @if (questions().length) {
              <div class="mt-3 rounded-lg border border-amber-400/30 bg-amber-400/5 p-2 text-xs">
                <b class="text-amber-300">Complete para ficar mais forte:</b>
                <ul class="mt-1 list-inside list-disc">@for (q of questions(); track q) { <li>{{ q }}</li> }</ul>
              </div>
            }
          </section>

          <!-- Formulário -->
          <section class="card space-y-2 p-4">
            <h2 class="section-title">{{ form().id ? 'Editar prova' : 'Nova prova' }}</h2>
            <input class="input w-full" placeholder="Título (ex.: Integração ERP × VTEX)" [ngModel]="form().title" (ngModelChange)="patch({ title: $event })" />
            <div class="grid grid-cols-2 gap-2">
              <select class="input" [ngModel]="form().type" (ngModelChange)="patch({ type: $event })">
                <option value="projeto">Projeto</option><option value="experiencia">Experiência</option>
                <option value="pesquisa">Pesquisa</option><option value="aula">Aula/curso</option><option value="repo">Repositório</option>
              </select>
              <input class="input" placeholder="Cliente (pode anonimizar)" [ngModel]="form().client" (ngModelChange)="patch({ client: $event })" />
            </div>
            <textarea class="input h-16 w-full" placeholder="Problema / contexto" [ngModel]="form().problem" (ngModelChange)="patch({ problem: $event })"></textarea>
            <textarea class="input h-20 w-full" placeholder="O que você construiu" [ngModel]="form().solution" (ngModelChange)="patch({ solution: $event })"></textarea>
            <textarea class="input h-16 w-full" placeholder="Resultado (números reais: tempo, custo, volume…)" [ngModel]="form().result" (ngModelChange)="patch({ result: $event })"></textarea>
            <input class="input w-full" placeholder="Tecnologias, separadas por vírgula" [ngModel]="(form().stack ?? []).join(', ')"
                   (ngModelChange)="patch({ stack: split($event) })" />
            <input class="input w-full" placeholder="Links de prova (repo, demo, artigo), separados por vírgula" [ngModel]="(form().links ?? []).join(', ')"
                   (ngModelChange)="patch({ links: split($event) })" />
            <textarea class="input h-16 w-full" placeholder="Resumo em inglês (para Upwork)" [ngModel]="form().summaryEn" (ngModelChange)="patch({ summaryEn: $event })"></textarea>
            <label class="flex items-center gap-2 text-xs text-sf-muted">
              <input type="checkbox" [ngModel]="form().public" (ngModelChange)="patch({ public: $event })" /> Mostrar no portfólio público
            </label>
            <div class="flex gap-2">
              <button type="button" class="btn btn-primary" [disabled]="!form().title?.trim()" (click)="save()">Salvar</button>
              @if (form().id) {
                <button type="button" class="btn" (click)="reset()">Nova</button>
                <button type="button" class="btn ml-auto text-red-300" (click)="remove()">Excluir</button>
              }
            </div>
          </section>
        </aside>
      </div>
    }

    <!-- ===== Lacunas ===== -->
    @if (tab() === 'lacunas') {
      <section class="mt-5">
        <p class="text-sm text-sf-muted">O que os freelas de classe A/B dos últimos 60 dias pedem × o que o Arsenal prova.
          Antes de construir algo novo, transforme as habilidades <b class="text-amber-300">sem prova</b> em provas (são trabalhos que você já fez).</p>
        <div class="mt-4 grid gap-4 md:grid-cols-3">
          @for (g of gapGroups(); track g.status) {
            <div class="card p-3">
              <div class="kpi-label" [class]="g.color">{{ g.label }}</div>
              <p class="mt-0.5 text-xs text-sf-muted">{{ g.hint }}</p>
              <div class="mt-2 flex flex-wrap gap-1.5">
                @for (x of g.items; track x.tag) { <span class="chip">{{ x.tag }} <b class="ml-1 text-sf-text">{{ x.count }}</b></span> }
                @empty { <span class="text-xs text-sf-muted">—</span> }
              </div>
            </div>
          }
        </div>
      </section>
    }

    <!-- ===== Perfil ===== -->
    @if (tab() === 'perfil' && profile(); as p) {
      <div class="mt-5 grid gap-6 lg:grid-cols-2">
        <section class="card space-y-3 p-4">
          <h2 class="section-title">Seu posicionamento</h2>
          <label class="block text-xs text-sf-muted">Frase de posicionamento (o nicho em que você é a escolha óbvia)
            <input class="input mt-1 w-full" [(ngModel)]="p.posicionamento" placeholder="IA aplicada e integrações que funcionam em produção" />
          </label>
          <label class="block text-xs text-sf-muted">Resumo
            <textarea class="input mt-1 h-28 w-full" [(ngModel)]="p.resumo"></textarea>
          </label>
          <label class="block text-xs text-sf-muted">Skills fortes (vírgula)
            <input class="input mt-1 w-full" [ngModel]="p.skills.fortes.join(', ')" (ngModelChange)="p.skills.fortes = split($event)" />
          </label>
          <label class="block text-xs text-sf-muted">Skills médias (vírgula)
            <input class="input mt-1 w-full" [ngModel]="p.skills.medias.join(', ')" (ngModelChange)="p.skills.medias = split($event)" />
          </label>
          <label class="block text-xs text-sf-muted">Palavras que eliminam um job (vírgula)
            <input class="input mt-1 w-full" [ngModel]="p.palavrasNegativas.join(', ')" (ngModelChange)="p.palavrasNegativas = split($event)" />
          </label>
          <div class="grid grid-cols-2 gap-2">
            <label class="block text-xs text-sf-muted">Meta diária de propostas
              <input type="number" min="1" class="input mt-1 w-full" [(ngModel)]="p.metaDiaria" />
            </label>
            <label class="block text-xs text-sf-muted">Valor mínimo/hora (R$)
              <input type="number" class="input mt-1 w-full" [(ngModel)]="p.preferencias.valorMinimoHoraBRL" />
            </label>
          </div>
          <label class="block text-xs text-sf-muted">Links públicos (rótulo|url, vírgula): GitHub, LinkedIn, portfólio
            <input class="input mt-1 w-full" [ngModel]="linksText(p)" (ngModelChange)="p.links = parseLinks($event)" />
          </label>
          <div class="flex gap-2">
            <button type="button" class="btn btn-primary" (click)="saveProfile(p)">Salvar perfil</button>
            <button type="button" class="btn" (click)="rescore()">Recalcular notas</button>
          </div>
        </section>

        <section class="space-y-3">
          <div class="card p-4">
            <h2 class="section-title">Auditor de perfil por plataforma</h2>
            <p class="mt-1 text-xs text-sf-muted">Gera título, bio, skills e serviços produtizados para conta nova competir. Copie para a plataforma.</p>
            <div class="mt-2 flex flex-wrap gap-1.5">
              @for (pl of platforms; track pl.id) {
                <button type="button" class="btn !py-1 text-xs" [class.!border-sf-accent]="platform() === pl.id"
                        [disabled]="busy() || !state.llmEnabled()" (click)="audit(pl.id)">{{ pl.label }}</button>
              }
            </div>
          </div>
          @if (busy()) { <p class="text-sm text-sf-muted">Auditor trabalhando…</p> }
          @if (currentAudit(); as a) {
            <div class="card space-y-3 p-4 text-sm">
              <div><div class="kpi-label">Título</div><p class="mt-1 font-medium">{{ a.titulo }}</p></div>
              <div><div class="kpi-label">Bio</div><p class="mt-1 whitespace-pre-line">{{ a.bio }}</p>
                <button type="button" class="mt-1 text-xs text-sf-accent hover:underline" (click)="copy(a.bio)">copiar bio</button></div>
              <div><div class="kpi-label">Skills</div><div class="mt-1 flex flex-wrap gap-1">@for (s of a.skills; track s) { <span class="chip">{{ s }}</span> }</div></div>
              <div><div class="kpi-label">Serviços produtizados</div><ul class="mt-1 list-inside list-disc">@for (s of a.servicos; track s) { <li>{{ s }}</li> }</ul></div>
              <div><div class="kpi-label">Próximas ações</div><ul class="mt-1 list-inside list-disc">@for (s of a.dicas; track s) { <li>{{ s }}</li> }</ul></div>
            </div>
          }
        </section>
      </div>
    }
  `,
})
export class Arsenal implements OnInit {
  protected readonly state = inject(AppState);
  private readonly api = inject(ApiService);

  protected readonly tabs: { id: Tab; label: string }[] = [
    { id: 'provas', label: 'Provas' }, { id: 'lacunas', label: 'Lacunas' }, { id: 'perfil', label: 'Perfil' },
  ];
  protected readonly platforms = PLATFORMS;
  protected readonly tab = signal<Tab>('provas');
  protected readonly evidence = signal<Evidence[]>([]);
  protected readonly form = signal<Partial<Evidence>>({ ...EMPTY });
  protected readonly notes = signal('');
  protected readonly questions = signal<string[]>([]);
  protected readonly busy = signal(false);
  protected readonly msg = signal('');
  protected readonly gaps = signal<Gap[]>([]);
  protected readonly profile = signal<Profile | null>(null);
  protected readonly audits = signal<Record<string, ProfileAudit | null>>({});
  protected readonly platform = signal('workana');
  protected readonly currentAudit = computed(() => this.audits()[this.platform()] ?? null);

  protected readonly gapGroups = computed(() => {
    const g = this.gaps();
    return [
      { status: 'sem-prova', label: 'Você sabe, mas não prova', color: 'text-amber-300', hint: 'Maior alavanca: cadastre um trabalho real que usou isso.', items: g.filter((x) => x.status === 'sem-prova') },
      { status: 'provado', label: 'Provado no Arsenal', color: 'text-sf-accent', hint: 'Terreno forte: priorize jobs com isso.', items: g.filter((x) => x.status === 'provado') },
      { status: 'fora', label: 'Fora do perfil', color: 'text-sf-muted', hint: 'Só vale um mini-projeto se aparecer muito e for perto do que você já faz.', items: g.filter((x) => x.status === 'fora') },
    ];
  });

  ngOnInit() {
    this.loadEvidence();
  }

  protected setTab(t: Tab) {
    this.tab.set(t);
    this.msg.set('');
    if (t === 'lacunas') this.api.gaps().subscribe((g) => this.gaps.set(g));
    if (t === 'perfil' && !this.profile()) {
      this.api.profile().subscribe((r) => {
        this.profile.set(structuredClone(r.profile));
        this.audits.set(r.audits);
      });
    }
  }

  private loadEvidence() {
    this.api.evidence().subscribe((e) => this.evidence.set(e));
  }

  protected completeness(e: Evidence) {
    return [e.problem, e.solution, e.result, e.links.length ? 'x' : ''].filter(Boolean).length;
  }

  protected edit(e: Evidence) {
    this.form.set({ ...e });
    this.questions.set([]);
  }

  protected reset() {
    this.form.set({ ...EMPTY });
    this.questions.set([]);
  }

  protected patch(p: Partial<Evidence>) {
    this.form.update((f) => ({ ...f, ...p }));
  }

  protected split(v: string) {
    return v.split(',').map((s) => s.trim()).filter(Boolean);
  }

  protected save() {
    this.api.saveEvidence(this.form()).subscribe({
      next: (e) => {
        this.form.set({ ...e });
        this.msg.set('Prova salva. Os agentes já podem citá-la.');
        this.loadEvidence();
      },
      error: (e) => this.msg.set(errMsg(e)),
    });
  }

  protected remove() {
    const id = this.form().id;
    if (!id || !confirm('Excluir esta prova do Arsenal?')) return;
    this.api.deleteEvidence(id).subscribe(() => {
      this.reset();
      this.loadEvidence();
    });
  }

  protected interview() {
    this.busy.set(true);
    this.api.draftEvidence(this.notes()).subscribe({
      next: (d) => {
        this.busy.set(false);
        this.form.set({
          ...EMPTY, title: d.titulo, type: d.tipo, problem: d.problema, solution: d.solucao, result: d.resultado,
          stack: d.stack, summaryEn: d.resumoEn,
        });
        this.questions.set(d.perguntas);
        this.msg.set('Rascunho pronto no formulário. Revise, complete e salve.');
      },
      error: (e) => {
        this.busy.set(false);
        this.msg.set(errMsg(e));
      },
    });
  }

  protected linksText(p: Profile) {
    return (p.links ?? []).map((l) => `${l.label}|${l.url}`).join(', ');
  }

  protected parseLinks(v: string) {
    return this.split(v).map((s) => {
      const [label, url] = s.includes('|') ? s.split('|') : [s, s];
      return { label: label.trim(), url: url.trim() };
    });
  }

  protected saveProfile(p: Profile) {
    this.api.saveProfile(p).subscribe({
      next: () => {
        this.msg.set('Perfil salvo.');
        this.state.refresh();
      },
      error: (e) => this.msg.set(errMsg(e)),
    });
  }

  protected rescore() {
    this.api.rescore().subscribe(() => {
      this.msg.set('Notas recalculadas com o perfil atual.');
      this.state.bump();
    });
  }

  protected audit(platform: string) {
    this.platform.set(platform);
    if (this.audits()[platform]) return;
    this.busy.set(true);
    this.api.auditProfile(platform).subscribe({
      next: (a) => {
        this.audits.update((x) => ({ ...x, [platform]: a }));
        this.busy.set(false);
      },
      error: (e) => {
        this.busy.set(false);
        this.msg.set(errMsg(e));
      },
    });
  }

  protected copy(t: string) {
    void navigator.clipboard.writeText(t);
  }
}
