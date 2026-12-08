import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { CollectService } from '../collectors/collect.service';
import { ok } from '../common/types';
import { DatabaseService } from '../db/database.service';
import { EVENT_TYPES, EventType, EvidenceInput, ProposalStatus, WorkRepo } from '../db/work.repo';
import { FullProfile, ProfileService } from '../scoring/profile.service';
import { AgentsService } from './agents.service';
import { AttackQueueService } from './attack-queue.service';
import { CopilotService } from './copilot.service';
import { LlmService, LlmUnavailableError } from '../llm/llm.service';

/** Erros dos agentes viram 400 com mensagem legível na interface. */
async function guard<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof NotFoundException) throw e;
    throw new BadRequestException((e as Error).message);
  }
}

@Controller('api')
export class AgentsController {
  constructor(
    private readonly db: DatabaseService,
    private readonly repo: WorkRepo,
    private readonly agents: AgentsService,
    private readonly profiles: ProfileService,
    private readonly collect: CollectService,
    private readonly llm: LlmService,
    private readonly copilot: CopilotService,
    private readonly attacks: AttackQueueService,
  ) {}

  /** Qual motor de IA está ligado, modelos e cota do dia. */
  @Get('llm/status')
  llmStatus() {
    return ok(this.llm.status());
  }

  /** Copiloto (agente ReAct em LangGraph com as ferramentas do searchFreela). */
  @Post('copilot')
  ask(@Body() body: { message: string; threadId?: string }) {
    if (!body?.message?.trim()) throw new BadRequestException('Escreva uma pergunta');
    return guard(async () => ok(await this.copilot.ask(body.message.trim().slice(0, 2000), body.threadId)));
  }

  private mustItem(id: string) {
    const it = this.db.get(id);
    if (!it) throw new NotFoundException('Item não encontrado');
    return it;
  }

  // ---------- dossiê do job (tudo que o painel lateral mostra) ----------
  /**
   * Executa uma ferramenta do copiloto pelo nome. É por aqui que o servidor MCP fala com o banco quando a API está
   * no ar: a API é a única dona do SQLite (dois processos escrevendo, um no Docker e outro no Windows, corrompem WAL).
   */
  @Post('tools/:name')
  runTool(@Param('name') name: string, @Body() args: Record<string, unknown>) {
    const t = this.copilot.tools().find((x) => x.name === name);
    if (!t) throw new NotFoundException(`Ferramenta desconhecida: ${name}`);
    return guard(async () => {
      const out = await (t as { invoke(a: unknown): Promise<unknown> }).invoke(args ?? {});
      return ok({ text: typeof out === 'string' ? out : JSON.stringify(out) });
    });
  }

  @Get('items/:id/dossier')
  dossier(@Param('id') id: string) {
    const item = this.mustItem(id);
    const intel = this.repo.getIntel(id);
    return ok({
      item,
      analysis: intel?.analysis ?? null,
      analyzedAt: intel?.analyzedAt ?? null,
      bids: intel?.bids ?? item.bids ?? null,
      enrichedAt: intel?.enrichedAt ?? null,
      proposals: this.repo.proposalsFor(id),
      events: this.repo.eventsFor(id),
      attack: this.attacks.stateFor(id),
      evidence: ((intel?.analysis?.evidenciasRelevantes ?? []) as number[])
        .map((eid) => this.repo.getEvidence(eid))
        .filter(Boolean),
    });
  }

  /** Põe o job na esteira e responde na hora; o progresso vem pelo dossiê ou por GET /attacks. */
  @Post('items/:id/attack')
  attack(@Param('id') id: string, @Query('force') force?: string) {
    if (!this.agents.enabled) throw new BadRequestException(new LlmUnavailableError().message);
    this.mustItem(id);
    const active = this.attacks.stateFor(id);
    if (active && !active.finishedAt) return ok(active);
    try {
      this.attacks.enqueue([id], { force: force === 'true', priority: 1 });
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
    return ok(this.attacks.stateFor(id));
  }

  // ---------- esteira de ataques ----------
  /** Painel da esteira: fila, rodando, terminados nas últimas `hours` horas, cota e estimativa. */
  @Get('attacks')
  board(@Query('hours') hours?: string) {
    return ok(this.attacks.board(Math.min(24 * 7, Math.max(1, Number(hours ?? 24) || 24))));
  }

  /** Enfileira vários jobs de uma vez. Não bloqueia: cada um roda quando houver vaga e cota. */
  @Post('attacks')
  enqueue(@Body() body: { ids: string[]; force?: boolean }) {
    const ids = Array.isArray(body?.ids) ? body.ids.filter((x) => typeof x === 'string').slice(0, 50) : [];
    if (!ids.length) throw new BadRequestException('Informe os ids dos jobs');
    return guard(async () => ok(this.attacks.enqueue(ids, { force: !!body.force })));
  }

  @Post('attacks/:id/cancel')
  cancelAttack(@Param('id') id: string) {
    return ok(this.attacks.cancel(Number(id)));
  }

  @Post('attacks/:id/retry')
  retryAttack(@Param('id') id: string) {
    return guard(async () => ok(this.attacks.retry(Number(id))));
  }

  /** Esvazia a fila (o que já está rodando termina). */
  @Post('attacks/cancel-queued')
  cancelQueued() {
    return ok({ cancelled: this.attacks.cancelQueued() });
  }

  /** Tira da lista os terminados; propostas e análises continuam salvas. */
  @Delete('attacks/finished')
  clearFinished() {
    return ok({ removed: this.attacks.clearFinished() });
  }

  /** Propostas pré-encaminhadas: tudo que está pronto para você revisar, copiar e enviar na plataforma. */
  @Get('proposals/ready')
  ready() {
    return ok(this.repo.readyToSend().flatMap(({ itemId, proposals }) => {
      const item = this.db.get(itemId);
      if (!item) return [];
      const a = this.repo.getIntel(itemId)?.analysis;
      return [{
        item, proposals,
        analysis: a ? { decisao: a.decisao, chanceVitoria: a.chanceVitoria, adequacao: a.adequacao, precoSugerido: a.precoSugerido, prazoSugerido: a.prazoSugerido, angulo: a.angulo, motivo: a.motivo } : null,
      }];
    }));
  }

  @Post('items/import')
  importJob(@Body() body: { url?: string; text?: string; title?: string; source?: string }) {
    return guard(async () => ok(await this.agents.importJob(body ?? {})));
  }

  @Post('items/:id/events')
  addEvent(@Param('id') id: string, @Body() body: { type: EventType; note?: string }) {
    this.mustItem(id);
    if (!EVENT_TYPES.includes(body?.type)) throw new BadRequestException('Tipo de evento inválido');
    const ev = this.repo.addEvent(id, body.type, body.note);
    const next = { respondida: 'conversa', entrevista: 'conversa', ganho: 'ganho', perdido: 'perdido' } as const;
    if (body.type in next) this.db.updateUser(id, { status: next[body.type as keyof typeof next] });
    return ok(ev);
  }

  @Post('items/:id/followup')
  followup(@Param('id') id: string) {
    return guard(async () => ok({ mensagem: await this.agents.followupMessage(id) }));
  }

  // ---------- propostas ----------
  @Patch('proposals/:id')
  updateProposal(@Param('id') id: string, @Body() body: { text?: string; price?: string; timeline?: string; status?: ProposalStatus; bid?: { amount?: number; days?: number } }) {
    if (body?.status && !['rascunho', 'descartada'].includes(body.status)) {
      throw new BadRequestException('Use /sent para marcar como enviada');
    }
    const p = this.repo.updateProposal(Number(id), body ?? {});
    if (!p) throw new NotFoundException('Proposta não encontrada');
    return ok(p);
  }

  /** O humano enviou na plataforma: registra a variante, o horário e move o job no funil. */
  @Post('proposals/:id/sent')
  sent(@Param('id') id: string) {
    const p = this.repo.markSent(Number(id));
    if (!p) throw new NotFoundException('Proposta não encontrada');
    this.db.updateUser(p.itemId, { status: 'candidatado' });
    this.repo.addEvent(p.itemId, 'enviada', `Variante ${p.variant}`);
    return ok(this.repo.getProposal(p.id));
  }

  // ---------- funil, digest e retrospectiva ----------
  @Get('funnel')
  funnel(@Query('days') days?: string) {
    return ok({
      ...this.repo.funnel(Number(days ?? 30)),
      followupsDue: this.repo.followupsDue(),
      retro: this.repo.getKv('retro') ?? null,
    });
  }

  @Post('digest')
  digest() {
    return guard(async () => ok({ text: await this.collect.digest() }));
  }

  @Post('retro')
  retro() {
    return guard(async () => ok(await this.agents.retro()));
  }

  // ---------- perfil ----------
  @Get('profile')
  profile() {
    return ok({
      profile: this.profiles.get(),
      audits: Object.fromEntries(
        ['workana', '99freelas', 'upwork', 'freelancer'].map((p) => [p, this.repo.getKv(`audit:${p}`) ?? null]),
      ),
    });
  }

  @Put('profile')
  saveProfile(@Body() body: Partial<FullProfile>) {
    if (!body || typeof body !== 'object') throw new BadRequestException('Perfil inválido');
    return ok(this.profiles.save(body));
  }

  @Post('profile/audit')
  audit(@Body() body: { platform: string }) {
    if (!body?.platform) throw new BadRequestException('Informe a plataforma');
    return guard(async () => ok(await this.agents.auditProfile(body.platform)));
  }

  // ---------- arsenal ----------
  @Get('evidence')
  listEvidence() {
    return ok(this.repo.listEvidence());
  }

  @Post('evidence')
  createEvidence(@Body() body: EvidenceInput) {
    if (!body?.title?.trim()) throw new BadRequestException('Título obrigatório');
    return ok(this.repo.createEvidence(body));
  }

  @Patch('evidence/:id')
  updateEvidence(@Param('id') id: string, @Body() body: Partial<EvidenceInput>) {
    const e = this.repo.updateEvidence(Number(id), body ?? {});
    if (!e) throw new NotFoundException('Evidência não encontrada');
    return ok(e);
  }

  @Delete('evidence/:id')
  deleteEvidence(@Param('id') id: string) {
    if (!this.repo.deleteEvidence(Number(id))) throw new NotFoundException('Evidência não encontrada');
    return ok({ deleted: true });
  }

  @Post('evidence/draft')
  draftEvidence(@Body() body: { notes: string }) {
    if (!body?.notes?.trim()) throw new BadRequestException('Escreva algumas anotações sobre o trabalho');
    return guard(async () => ok(await this.agents.draftEvidence(body.notes)));
  }

  @Get('evidence/gaps')
  gaps() {
    return ok(this.agents.gaps());
  }
}
