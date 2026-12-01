import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { forkJoin } from 'rxjs';
import { ApiService, errMsg } from '../../core/api.service';
import { GraphEdge, GraphNode, GraphStats, Niche, TerrainRow, Terreno } from '../../domain/types';
import { relative } from '../../shared/format';

const TERRENO: Record<Terreno, { label: string; hint: string; chip: string; fill: string }> = {
  favoravel: { label: 'Favorável', hint: 'Há demanda e você tem prova no Arsenal: ataque aqui.', chip: 'bg-emerald-400/15 text-emerald-300', fill: '#34D399' },
  fortificar: { label: 'Fortificar', hint: 'Você declara a skill mas não tem prova: crie um estudo de caso.', chip: 'bg-amber-400/15 text-amber-300', fill: '#FBBF24' },
  reconhecer: { label: 'Reconhecer', hint: 'Muito pedida e fora do seu perfil: avalie se vale aprender.', chip: 'bg-sky-400/15 text-sky-300', fill: '#38BDF8' },
  evitar: { label: 'Evitar', hint: 'Pouca demanda e fora do perfil.', chip: 'bg-slate-400/15 text-slate-300', fill: '#64748B' },
};

interface P { id: string; x: number; y: number; vx: number; vy: number; r: number; n: GraphNode }

const W = 640;
const H = 440;

/**
 * Layout de forças simples (sem biblioteca): repulsão entre todos os nós, molas nas arestas e
 * gravidade para o centro. Roda uma vez, de forma determinística, e o resultado vira SVG.
 */
function layout(nodes: GraphNode[], edges: GraphEdge[]): P[] {
  const maxD = Math.max(1, ...nodes.map((n) => Number(n.data.demanda ?? 0)));
  const ps: P[] = nodes.map((n, i) => {
    const a = (i / nodes.length) * Math.PI * 2;
    const r = n.type === 'me' ? 16 : n.type === 'evidence' ? 7 : 5 + 13 * Math.sqrt(Number(n.data.demanda ?? 0) / maxD);
    return { id: n.id, n, r, x: W / 2 + Math.cos(a) * 170, y: H / 2 + Math.sin(a) * 140, vx: 0, vy: 0 };
  });
  const by = new Map(ps.map((p) => [p.id, p]));
  const springs = edges.map((e) => ({ a: by.get(e.src)!, b: by.get(e.dst)!, e })).filter((s) => s.a && s.b);
  const me = by.get('me');
  for (let it = 0; it < 320; it++) {
    const t = 1 - it / 320;
    for (let i = 0; i < ps.length; i++) {
      for (let j = i + 1; j < ps.length; j++) {
        const a = ps[i], b = ps[j];
        let dx = a.x - b.x, dy = a.y - b.y;
        const d2 = Math.max(30, dx * dx + dy * dy);
        const f = 5200 / d2;
        const d = Math.sqrt(d2);
        dx /= d; dy /= d;
        a.vx += dx * f; a.vy += dy * f; b.vx -= dx * f; b.vy -= dy * f;
      }
    }
    for (const s of springs) {
      const rest = s.e.rel === 'CO_OCCURS' ? 105 : 60;
      const k = s.e.rel === 'CO_OCCURS' ? 0.02 * Math.min(3, s.e.weight / 2) : 0.012;
      const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y;
      const d = Math.max(1, Math.hypot(dx, dy));
      const f = (d - rest) * k;
      s.a.vx += (dx / d) * f; s.a.vy += (dy / d) * f; s.b.vx -= (dx / d) * f; s.b.vy -= (dy / d) * f;
    }
    for (const p of ps) {
      p.vx += (W / 2 - p.x) * 0.004; p.vy += (H / 2 - p.y) * 0.006;
      if (p === me) { p.vx += (W / 2 - p.x) * 0.1; p.vy += (H / 2 - p.y) * 0.1; }
      p.x += Math.max(-12, Math.min(12, p.vx)) * t; p.y += Math.max(-12, Math.min(12, p.vy)) * t;
      p.vx *= 0.6; p.vy *= 0.6;
      p.x = Math.max(p.r + 40, Math.min(W - p.r - 40, p.x));
      p.y = Math.max(p.r + 4, Math.min(H - p.r - 4, p.y));
    }
  }
  return ps;
}

@Component({
  selector: 'sf-terrain',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="flex flex-wrap items-end gap-3">
      <div>
        <h1 class="text-xl font-semibold">Terreno</h1>
        <p class="mt-1 max-w-3xl text-sm text-sf-muted">
          “Quem conhece o terreno não se expõe ao perigo.” O grafo cruza o que o mercado pede, quanta concorrência
          existe e o que você consegue provar, para mostrar onde lutar.
        </p>
      </div>
      @if (stats(); as s) {
        <span class="ml-auto text-xs text-sf-muted">{{ s.jobs }} jobs · {{ s.skills }} skills · {{ s.edges }} arestas · atualizado {{ rel(s.builtAt ?? undefined) }}</span>
      }
    </div>

    @if (error()) { <div class="mt-4 rounded-lg border border-red-400/30 bg-red-400/10 p-3 text-sm text-red-300">{{ error() }}</div> }

    <div class="mt-5 grid gap-4 lg:grid-cols-[1fr_320px]">
      <!-- Grafo -->
      <section class="card min-w-0 p-3">
        <div class="flex flex-wrap items-center gap-3 px-1 text-xs text-sf-muted">
          <span class="section-title">Mapa</span>
          <span class="flex items-center gap-1"><span class="h-2.5 w-2.5 rotate-45 bg-violet-300"></span>prova</span>
          @for (t of terrenos; track t) {
            <span class="flex items-center gap-1"><span class="h-2.5 w-2.5 rounded-full" [style.background]="style[t].fill"></span>{{ style[t].label }}</span>
          }
          <span class="ml-auto">tamanho = demanda · linha = aparecem juntas</span>
        </div>
        @if (points().length) {
          <svg [attr.viewBox]="'0 0 ' + w + ' ' + h" class="mt-2 h-auto w-full" role="img" aria-label="Grafo de skills, provas e você">
            @for (l of lines(); track $index) {
              <line [attr.x1]="l.x1" [attr.y1]="l.y1" [attr.x2]="l.x2" [attr.y2]="l.y2" [attr.stroke]="l.color"
                    [attr.stroke-width]="l.width" [attr.stroke-dasharray]="l.dash" [attr.opacity]="hover() && !l.touches.includes(hover()!) ? 0.06 : l.opacity" />
            }
            @for (p of points(); track p.id) {
              <g (mouseenter)="hover.set(p.id)" (mouseleave)="hover.set(null)" class="cursor-default"
                 [attr.opacity]="hover() && hover() !== p.id && !neighbors().has(p.id) ? 0.25 : 1">
                @if (p.n.type === 'evidence') {
                  <rect [attr.x]="p.x - p.r" [attr.y]="p.y - p.r" [attr.width]="p.r * 2" [attr.height]="p.r * 2" fill="#C4B5FD"
                        [attr.transform]="'rotate(45 ' + p.x + ' ' + p.y + ')'" />
                } @else {
                  <circle [attr.cx]="p.x" [attr.cy]="p.y" [attr.r]="p.r" [attr.fill]="fill(p.n)" fill-opacity="0.85" stroke="#0E1013" stroke-width="1.5" />
                }
                @if (p.n.type !== 'evidence' || hover() === p.id) {
                  <text [attr.x]="p.x" [attr.y]="p.y + p.r + 11" text-anchor="middle" font-size="10" fill="#E8EBEF" fill-opacity="0.85">{{ short(p.n.label) }}</text>
                }
                <title>{{ p.n.label }}{{ p.n.data.demanda ? ' · ' + p.n.data.demanda + ' jobs' : '' }}</title>
              </g>
            }
          </svg>
        } @else if (!loading()) {
          <p class="p-6 text-sm text-sf-muted">Sem dados ainda. Rode uma coleta para o grafo se formar.</p>
        }
      </section>

      <!-- Nichos -->
      <section class="card p-3">
        <h2 class="section-title px-1">Nichos detectados</h2>
        <p class="mt-1 px-1 text-xs text-sf-muted">Skills que os clientes pedem juntas (comunidades no grafo).</p>
        <ul class="mt-2 space-y-2">
          @for (n of niches().slice(0, 7); track n.nome) {
            <li class="rounded-lg border border-sf-border p-2.5">
              <div class="flex items-center gap-2 text-sm font-medium">
                <span class="truncate">{{ n.nome }}</span>
                <span class="ml-auto shrink-0 text-xs tabular-nums text-sf-muted">{{ n.demanda }} jobs</span>
              </div>
              <div class="mt-1.5 h-1.5 rounded-full bg-sf-raised" [title]="'Aderência: ' + n.aderencia + '% das skills você declara ou prova'">
                <div class="h-1.5 rounded-full bg-sf-accent" [style.width.%]="n.aderencia"></div>
              </div>
              <div class="mt-1 text-xs text-sf-muted">
                aderência {{ n.aderencia }}%@if (n.mediaPropostas !== null) { · ~{{ n.mediaPropostas }} propostas/job }
              </div>
              <div class="mt-1.5 flex flex-wrap gap-1">
                @for (s of n.skills.slice(0, 8); track s) { <span class="chip">{{ s }}</span> }
                @if (n.skills.length > 8) { <span class="chip">+{{ n.skills.length - 8 }}</span> }
              </div>
            </li>
          }
        </ul>
      </section>
    </div>

    <!-- Tabela -->
    <section class="card mt-4 min-w-0 p-3">
      <div class="flex flex-wrap items-center gap-2 px-1">
        <h2 class="section-title">Skills por oportunidade</h2>
        <div class="ml-auto flex flex-wrap gap-1 text-xs">
          <button type="button" class="rounded-md px-2 py-1" [class]="!filter() ? 'bg-sf-raised text-sf-text' : 'text-sf-muted'" (click)="filter.set(null)">Todas</button>
          @for (t of terrenos; track t) {
            <button type="button" class="rounded-md px-2 py-1" [class]="filter() === t ? style[t].chip : 'text-sf-muted hover:text-sf-text'"
                    [title]="style[t].hint" (click)="filter.set(t)">{{ style[t].label }} · {{ count(t) }}</button>
          }
        </div>
      </div>
      <div class="mt-2 overflow-x-auto">
        <table class="w-full text-sm">
          <thead class="text-left text-xs text-sf-muted">
            <tr class="border-b border-sf-border">
              <th class="px-2 py-2 font-medium">Skill</th>
              <th class="px-2 py-2 font-medium">Terreno</th>
              <th class="px-2 py-2 text-right font-medium" title="Jobs dos últimos 60 dias que pedem a skill">Demanda</th>
              <th class="px-2 py-2 text-right font-medium">Classe A</th>
              <th class="px-2 py-2 text-right font-medium" title="Média de propostas concorrentes por job">Concorrência</th>
              <th class="px-2 py-2 text-right font-medium">Provas</th>
              <th class="px-2 py-2 text-right font-medium" title="Enviadas → respostas">Resultado</th>
              <th class="w-40 px-2 py-2 font-medium">Oportunidade</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            @for (r of rows(); track r.skill) {
              <tr class="border-b border-sf-border/50 hover:bg-sf-raised/40">
                <td class="px-2 py-1.5 font-medium">
                  {{ r.skill }}@if (r.declarada) { <span class="ml-1 text-xs text-sf-muted">({{ r.declarada }})</span> }
                </td>
                <td class="px-2 py-1.5"><span class="rounded px-1.5 py-0.5 text-xs" [class]="style[r.terreno].chip" [title]="style[r.terreno].hint">{{ style[r.terreno].label }}</span></td>
                <td class="px-2 py-1.5 text-right tabular-nums">{{ r.demanda }}</td>
                <td class="px-2 py-1.5 text-right tabular-nums">{{ r.classeA }}</td>
                <td class="px-2 py-1.5 text-right tabular-nums" [class.text-amber-300]="(r.mediaPropostas ?? 0) > 25">{{ r.mediaPropostas ?? '—' }}</td>
                <td class="px-2 py-1.5 text-right tabular-nums">{{ r.provas || '—' }}</td>
                <td class="px-2 py-1.5 text-right tabular-nums text-sf-muted">{{ r.enviadas ? r.enviadas + ' → ' + r.respostas : '—' }}</td>
                <td class="px-2 py-1.5">
                  <div class="flex items-center gap-2">
                    <div class="h-1.5 flex-1 rounded-full bg-sf-raised"><div class="h-1.5 rounded-full" [style.width.%]="r.oportunidade" [style.background]="style[r.terreno].fill"></div></div>
                    <span class="w-7 text-right text-xs tabular-nums">{{ r.oportunidade }}</span>
                  </div>
                </td>
                <td class="whitespace-nowrap px-2 py-1.5 text-right text-xs">
                  <a routerLink="/explorar" [queryParams]="{ q: r.skill, kind: 'freela' }" class="text-sf-accent hover:underline">jobs</a>
                  @if (r.terreno === 'fortificar') { · <a routerLink="/arsenal" class="text-amber-300 hover:underline">criar prova</a> }
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    </section>
  `,
})
export class Terrain {
  private readonly api = inject(ApiService);
  protected readonly w = W;
  protected readonly h = H;
  protected readonly style = TERRENO;
  protected readonly terrenos: Terreno[] = ['favoravel', 'fortificar', 'reconhecer', 'evitar'];
  protected readonly rel = relative;

  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly stats = signal<GraphStats | null>(null);
  protected readonly terrain = signal<TerrainRow[]>([]);
  protected readonly niches = signal<Niche[]>([]);
  protected readonly graph = signal<{ nodes: GraphNode[]; edges: GraphEdge[] }>({ nodes: [], edges: [] });
  protected readonly filter = signal<Terreno | null>(null);
  protected readonly hover = signal<string | null>(null);

  protected readonly rows = computed(() => this.terrain().filter((r) => !this.filter() || r.terreno === this.filter()).slice(0, 60));
  protected readonly points = computed(() => layout(this.graph().nodes, this.graph().edges));
  protected readonly lines = computed(() => {
    const by = new Map(this.points().map((p) => [p.id, p]));
    return this.graph().edges
      .map((e) => ({ e, a: by.get(e.src), b: by.get(e.dst) }))
      .filter((x) => x.a && x.b)
      .map(({ e, a, b }) => ({
        x1: a!.x, y1: a!.y, x2: b!.x, y2: b!.y, touches: [e.src, e.dst],
        color: e.rel === 'HAS_SKILL' ? '#34D399' : e.rel === 'PROVES' ? '#C4B5FD' : '#8A94A3',
        width: e.rel === 'CO_OCCURS' ? Math.min(3, 0.4 + e.weight / 4) : 1,
        dash: e.rel === 'HAS_SKILL' ? '3 3' : null,
        opacity: e.rel === 'CO_OCCURS' ? 0.35 : 0.5,
      }));
  });
  protected readonly neighbors = computed(() => {
    const h = this.hover();
    const s = new Set<string>();
    if (h) for (const e of this.graph().edges) { if (e.src === h) s.add(e.dst); if (e.dst === h) s.add(e.src); }
    return s;
  });

  constructor() {
    forkJoin({ stats: this.api.graphStats(), terrain: this.api.terrain(), niches: this.api.niches(), graph: this.api.graphOverview(26) }).subscribe({
      next: (r) => {
        this.stats.set(r.stats);
        this.terrain.set(r.terrain);
        this.niches.set(r.niches);
        // "você" ligado a todas as suas skills vira um novelo no centro; a cor do terreno já mostra essa relação
        this.graph.set({ nodes: r.graph.nodes.filter((n) => n.type !== 'me'), edges: r.graph.edges.filter((e) => e.rel !== 'HAS_SKILL') });
        this.loading.set(false);
      },
      error: (e) => {
        this.error.set(errMsg(e));
        this.loading.set(false);
      },
    });
  }

  protected count(t: Terreno) {
    return this.terrain().filter((r) => r.terreno === t).length;
  }

  protected fill(n: GraphNode) {
    if (n.type === 'me') return '#34D399';
    return n.data.terreno ? TERRENO[n.data.terreno].fill : '#64748B';
  }

  protected short(s: string) {
    return s.length > 18 ? `${s.slice(0, 17)}…` : s;
  }
}
