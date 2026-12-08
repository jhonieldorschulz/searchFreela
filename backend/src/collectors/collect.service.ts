import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import { AlertService } from '../alerts/alert.service';
import { env } from '../common/config';
import { DatabaseService } from '../db/database.service';
import { keywordScore } from '../scoring/keyword-scorer';
import { LlmScorerService } from '../scoring/llm-scorer.service';
import { ProfileService } from '../scoring/profile.service';
import { AttackQueueService } from '../agents/attack-queue.service';
import { WorkRepo } from '../db/work.repo';
import { ItemKind } from '../common/types';
import { Collector } from './collector';
import { buildCollectors } from './registry';
import { HttpError } from './http';

export interface CollectSummary {
  startedAt: string;
  finishedAt: string;
  sources: { id: string; ok: boolean; found: number; newCount: number; error?: string }[];
  newTotal: number;
  llmEvaluated: number;
  attacked: number;
  alerted: number;
}

@Injectable()
export class CollectService implements OnApplicationBootstrap {
  private readonly log = new Logger(CollectService.name);
  private running: Promise<CollectSummary> | null = null;
  readonly collectors: Collector[] = buildCollectors();
  lastSummary: CollectSummary | null = null;

  constructor(
    private readonly db: DatabaseService,
    private readonly llm: LlmScorerService,
    private readonly alerts: AlertService,
    private readonly scheduler: SchedulerRegistry,
    private readonly profiles: ProfileService,
    private readonly attacks: AttackQueueService,
    private readonly repo: WorkRepo,
  ) {}

  onApplicationBootstrap() {
    const expr = env('COLLECT_CRON', '0 */3 * * *');
    if (expr !== 'off') {
      const job = CronJob.from({ cronTime: expr, onTick: () => void this.run().catch(() => undefined), start: true });
      this.scheduler.addCronJob('collect', job as any);
      this.log.log(`Coleta agendada: "${expr}"`);
    }
    // "A velocidade é a essência da guerra": freelas são checados com muito mais frequência
    const fast = env('COLLECT_FREELA_CRON', '*/20 * * * *');
    if (fast !== 'off') {
      const fj = CronJob.from({ cronTime: fast, onTick: () => void this.run(undefined, 'freela').catch(() => undefined), start: true });
      this.scheduler.addCronJob('collect-freela', fj as any);
      this.log.log(`Coleta rápida de freelas: "${fast}"`);
    }
    const digest = env('DIGEST_CRON', '0 8 * * *');
    if (digest !== 'off') {
      const dj = CronJob.from({ cronTime: digest, onTick: () => void this.digest().catch(() => undefined), start: true });
      this.scheduler.addCronJob('digest', dj as any);
    }
    if (env('COLLECT_ON_START', 'true') === 'true') setTimeout(() => void this.run().catch(() => undefined), 2000);
  }

  get isRunning() {
    return !!this.running;
  }

  /** Executa a coleta (todas as fontes ativas ou só uma). Chamadas concorrentes reaproveitam a execução em curso. */
  run(only?: string, kind?: ItemKind): Promise<CollectSummary> {
    if (this.running) return this.running;
    this.running = this.doRun(only, kind).finally(() => (this.running = null));
    return this.running;
  }

  private async doRun(only?: string, kind?: ItemKind): Promise<CollectSummary> {
    const startedAt = new Date().toISOString();
    const profile = this.profiles.get();
    const targets = this.collectors.filter((c) => (only ? c.id === only : c.enabled && (!kind || c.kind === kind)));
    const sources: CollectSummary['sources'] = [];
    const newIds: string[] = [];

    for (const c of targets) {
      // fonte barrada pelo Cloudflare: a coleta agendada descansa algumas horas em vez de insistir a cada 20 min
      if (!only && this.blockedRecently(c.id)) continue;
      const runId = this.db.startRun(c.id);
      try {
        const raw = await c.collect();
        const fresh = this.db.upsert(c.id, c.name, c.kind, raw);
        for (const it of this.db.getMany(fresh)) {
          const s = keywordScore(it, profile);
          this.db.setScore(it.id, s.score, s.reasons);
        }
        newIds.push(...fresh);
        this.db.finishRun(runId, true, raw.length, fresh.length);
        sources.push({ id: c.id, ok: true, found: raw.length, newCount: fresh.length });
        this.log.log(`${c.name}: ${raw.length} encontrados, ${fresh.length} novos`);
        this.repo.setKv(`blocked:${c.id}`, null);
      } catch (e) {
        let msg = (e as Error).message;
        if (c.assisted && e instanceof HttpError && [403, 429, 503].includes(e.status)) {
          this.repo.setKv(`blocked:${c.id}`, new Date().toISOString());
          msg = `Bloqueado pela proteção anti-robô do site (HTTP ${e.status}). Use a coleta assistida em Fontes; ` +
            `a coleta automática tenta de novo em ${this.blockedHours} h.`;
        }
        this.db.finishRun(runId, false, 0, 0, msg);
        sources.push({ id: c.id, ok: false, found: 0, newCount: 0, error: msg });
        this.log.warn(`${c.name}: falhou (${msg})`);
      }
    }

    const after = await this.processNew(newIds, profile);
    const summary: CollectSummary = {
      startedAt, finishedAt: new Date().toISOString(), sources, newTotal: newIds.length, ...after,
    };
    this.lastSummary = summary;
    return summary;
  }

  /** Horas de descanso de uma fonte barrada antes de a coleta automática tentar de novo. */
  get blockedHours(): number {
    return Number(env('ASSISTED_RETRY_HOURS', '6')) || 6;
  }

  /** Quando a fonte foi barrada pela última vez, se ainda estiver no período de descanso. */
  blockedSince(id: string): string | null {
    const at = this.repo.getKv<string | null>(`blocked:${id}`);
    return at && Date.now() - Date.parse(at) < this.blockedHours * 3600000 ? at : null;
  }

  private blockedRecently(id: string) {
    return !!this.blockedSince(id);
  }

  /**
   * Coleta assistida: a página veio do seu navegador (favorito "Enviar ao searchFreela"). Mesmo parser, mesma
   * nota, mesma esteira; a triagem por IA e os alertas seguem em segundo plano para a resposta ser imediata.
   */
  importPage(url: string, html: string) {
    let host = '';
    try {
      host = new URL(url).hostname.toLowerCase();
    } catch {
      throw new Error('Endereço da página inválido');
    }
    const c = this.collectors.find((x) => x.assisted?.hosts.includes(host));
    if (!c?.assisted) throw new Error(`${host} não tem coleta assistida. Fontes aceitas: ${this.assistedHosts().join(', ')}`);
    const raw = c.assisted.parse(html);
    if (!raw.length) {
      throw new Error(`Não achei jobs nesta página do ${c.name}. Abra uma listagem (ex.: ${c.assisted.urls[0]}) e clique no favorito de novo.`);
    }
    const profile = this.profiles.get();
    const runId = this.db.startRun(c.id);
    const fresh = this.db.upsert(c.id, c.name, c.kind, raw);
    for (const it of this.db.getMany(fresh)) {
      const s = keywordScore(it, profile);
      this.db.setScore(it.id, s.score, s.reasons);
    }
    this.db.finishRun(runId, true, raw.length, fresh.length);
    this.repo.setKv(`assisted:${c.id}`, new Date().toISOString());
    this.log.log(`${c.name} (coleta assistida): ${raw.length} encontrados, ${fresh.length} novos`);
    void this.processNew(fresh, profile).catch((e) => this.log.warn(`Pós-importação falhou: ${(e as Error).message}`));
    const items = this.db.getMany(fresh).sort((a, b) => b.score - a.score);
    return {
      source: c.id, name: c.name, found: raw.length, newCount: fresh.length,
      top: items.slice(0, 5).map((i) => ({ id: i.id, title: i.title, score: i.score, classe: i.classe })),
    };
  }

  assistedHosts() {
    return this.collectors.flatMap((c) => c.assisted?.hosts ?? []);
  }

  /** Depois de gravar itens novos: triagem por IA, esteira automática e alertas. */
  private async processNew(newIds: string[], profile: ReturnType<ProfileService['get']>) {
    // Passo 4a: avaliação por LLM nos novos itens mais promissores
    let llmEvaluated = 0;
    if (this.llm.canRun() && newIds.length) {
      const min = Number(env('LLM_MIN_KEYWORD_SCORE', '35'));
      const max = Number(env('LLM_MAX_PER_RUN', '25'));
      const candidates = this.db
        .getMany(newIds)
        .filter((i) => i.score >= min)
        .sort((a, b) => b.score - a.score)
        .slice(0, max);
      for (const it of candidates) {
        if (!this.llm.canRun()) break; // cota reservada para os ataques
        const ev = await this.llm.evaluate(it, profile);
        if (!ev) continue;
        const extra = [ev.valor && `Valor: ${ev.valor}`, ev.prazo && `Prazo: ${ev.prazo}`].filter(Boolean).join(' · ');
        this.db.setLlm(it.id, ev.nota, extra ? `${ev.resumo}\n${extra}` : ev.resumo);
        llmEvaluated++;
      }
    }

    // Passo 5: os melhores freelas novos entram na esteira de ataques (não espera terminar)
    let attacked = 0;
    try {
      const best = this.db.getMany(newIds).sort((a, b) => (b.llmScore ?? b.score) - (a.llmScore ?? a.score));
      attacked = this.attacks.autoEnqueue(best);
    } catch (e) {
      this.log.warn(`Ataque automático falhou: ${(e as Error).message}`);
    }

    // Passo 4b: alertas
    const toAlert = this.db
      .getMany(newIds)
      .filter((i) => !i.alertedAt && (i.llmScore ?? i.score) >= this.alerts.minScore)
      .sort((a, b) => (b.llmScore ?? b.score) - (a.llmScore ?? a.score));
    const sent = await this.alerts.send(toAlert);
    if (sent) toAlert.forEach((i) => this.db.markAlerted(i.id));
    return { llmEvaluated, attacked, alerted: sent ? toAlert.length : 0 };
  }

  /** Recalcula a nota por palavras-chave de todos os itens (útil depois de editar config/profile.json). */
  rescoreAll(): number {
    const profile = this.profiles.get();
    const ids = this.db.allIds();
    for (const it of this.db.getMany(ids)) {
      const s = keywordScore(it, profile);
      this.db.setScore(it.id, s.score, s.reasons);
    }
    return ids.length;
  }

  /** Sentinela: resumo diário no Telegram com o que exige ação hoje. */
  async digest(): Promise<string> {
    const funnel = this.repo.funnel(30);
    const due = this.repo.followupsDue();
    const ready = this.db.query({ status: ['novo', 'interessa'], kind: 'freela', pageSize: 50 }).items.filter((i) => i.hasDraft);
    const fresh = this.db.query({ status: 'novo', kind: 'freela', minScore: 70, sort: 'recent', pageSize: 10 }).items;
    const meta = this.profiles.get().metaDiaria ?? Number(env('DAILY_GOAL', '5'));
    const lines = [
      `☀ searchFreela — plano do dia`,
      `Meta: ${meta} propostas · 30d: ${funnel.sent} enviadas, ${funnel.replied} respostas, ${funnel.won} ganhos`,
    ];
    if (ready.length) lines.push('', `✍ ${ready.length} proposta(s) prontas para revisar:`, ...ready.slice(0, 8).map((i) => `• [${i.classe}] ${i.title}\n${i.url}`));
    if (fresh.length) lines.push('', `⚔ ${fresh.length} job(s) classe A esperando decisão:`, ...fresh.slice(0, 5).map((i) => `• ${i.title} — ${i.sourceName}`));
    if (due.length) lines.push('', `⏰ Follow-up devido (${due.length}):`, ...due.slice(0, 8).map((f) => `• ${f.title} (${f.daysSinceSent}d sem resposta)\n${f.url}`));
    const text = lines.join('\n');
    await this.alerts.sendText(text);
    return text;
  }
}
