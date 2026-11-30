import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { CollectService } from '../collectors/collect.service';
import { ItemKind, ItemStatus, ok } from '../common/types';
import { DatabaseService } from '../db/database.service';
import { LlmScorerService } from '../scoring/llm-scorer.service';
import { loadProfile } from '../scoring/profile';

const KINDS: ItemKind[] = ['freela', 'vaga', 'edital'];
const STATUSES: ItemStatus[] = ['novo', 'interessa', 'candidatado', 'descartado'];

@Controller('api')
export class ItemsController {
  constructor(
    private readonly db: DatabaseService,
    private readonly collect: CollectService,
    private readonly llm: LlmScorerService,
  ) {}

  @Get('items')
  list(
    @Query('kind') kind?: string,
    @Query('source') source?: string,
    @Query('status') status?: string,
    @Query('q') q?: string,
    @Query('minScore') minScore?: string,
    @Query('sort') sort?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    const res = this.db.query({
      kind: KINDS.includes(kind as ItemKind) ? (kind as ItemKind) : undefined,
      source: source || undefined,
      status: status === 'ativos' ? 'ativos' : STATUSES.includes(status as ItemStatus) ? (status as ItemStatus) : undefined,
      q: q?.trim() || undefined,
      minScore: minScore ? Number(minScore) : undefined,
      sort: sort === 'recent' || sort === 'deadline' ? sort : 'score',
      page: page ? Number(page) : 1,
      pageSize: pageSize ? Number(pageSize) : 50,
    });
    return ok(res.items, { total: res.total, page: Number(page ?? 1), pageSize: Number(pageSize ?? 50) });
  }

  @Get('items/:id')
  get(@Param('id') id: string) {
    const it = this.db.get(id);
    if (!it) throw new NotFoundException('Item não encontrado');
    return ok(it);
  }

  @Patch('items/:id')
  update(@Param('id') id: string, @Body() body: { status?: ItemStatus; notes?: string }) {
    if (body.status && !STATUSES.includes(body.status)) throw new BadRequestException('Status inválido');
    const it = this.db.updateUser(id, { status: body.status, notes: body.notes });
    if (!it) throw new NotFoundException('Item não encontrado');
    return ok(it);
  }

  @Post('items/:id/evaluate')
  async evaluate(@Param('id') id: string) {
    const it = this.db.get(id);
    if (!it) throw new NotFoundException('Item não encontrado');
    if (!this.llm.enabled) throw new BadRequestException('Defina ANTHROPIC_API_KEY no backend/.env para usar a avaliação por IA.');
    const ev = await this.llm.evaluate(it, loadProfile());
    if (!ev) throw new BadRequestException('Não foi possível avaliar agora. Veja o log do backend.');
    const extra = [ev.valor && `Valor: ${ev.valor}`, ev.prazo && `Prazo: ${ev.prazo}`].filter(Boolean).join(' · ');
    this.db.setLlm(id, ev.nota, extra ? `${ev.resumo}\n${extra}` : ev.resumo);
    return ok(this.db.get(id));
  }

  @Get('stats')
  stats() {
    return ok({
      byKind: this.db.stats(),
      running: this.collect.isRunning,
      lastRun: this.collect.lastSummary ?? this.lastRunFromDb(),
      llmEnabled: this.llm.enabled,
    });
  }

  /** Resumo da última coleta a partir do banco (quando o servidor acabou de reiniciar). */
  private lastRunFromDb() {
    const runs = Object.values(this.db.lastRuns()).filter((r) => r.finishedAt);
    if (!runs.length) return null;
    const finished = runs.map((r) => r.finishedAt!).sort().at(-1)!;
    return {
      startedAt: runs.map((r) => r.startedAt).sort()[0],
      finishedAt: finished,
      sources: runs.map((r) => ({ id: r.source, ok: r.ok, found: r.found, newCount: r.newCount, error: r.error })),
      newTotal: runs.reduce((a, r) => a + (r.newCount ?? 0), 0),
      llmEvaluated: 0,
      alerted: 0,
    };
  }

  @Get('sources')
  sources() {
    const runs = this.db.lastRuns();
    return ok(
      this.collect.collectors.map((c) => ({
        id: c.id, name: c.name, kind: c.kind, homepage: c.homepage, method: c.method,
        enabled: c.enabled, disabledReason: c.disabledReason, lastRun: runs[c.id] ?? null,
      })),
    );
  }

  @Post('collect')
  async runCollect(@Query('source') source?: string, @Query('wait') wait?: string) {
    if (source && !this.collect.collectors.some((c) => c.id === source)) throw new BadRequestException('Fonte desconhecida');
    const p = this.collect.run(source);
    if (wait === 'true') return ok(await p);
    p.catch(() => undefined);
    return ok({ started: true });
  }

  @Post('rescore')
  rescore() {
    return ok({ rescored: this.collect.rescoreAll() });
  }
}
