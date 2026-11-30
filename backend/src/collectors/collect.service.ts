import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import { AlertService } from '../alerts/alert.service';
import { env } from '../common/config';
import { DatabaseService } from '../db/database.service';
import { keywordScore } from '../scoring/keyword-scorer';
import { LlmScorerService } from '../scoring/llm-scorer.service';
import { loadProfile } from '../scoring/profile';
import { Collector } from './collector';
import { buildCollectors } from './registry';

export interface CollectSummary {
  startedAt: string;
  finishedAt: string;
  sources: { id: string; ok: boolean; found: number; newCount: number; error?: string }[];
  newTotal: number;
  llmEvaluated: number;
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
  ) {}

  onApplicationBootstrap() {
    const expr = env('COLLECT_CRON', '0 */3 * * *');
    const job = CronJob.from({ cronTime: expr, onTick: () => void this.run().catch(() => undefined), start: true });
    this.scheduler.addCronJob('collect', job as any);
    this.log.log(`Coleta agendada: "${expr}"`);
    if (env('COLLECT_ON_START', 'true') === 'true') setTimeout(() => void this.run().catch(() => undefined), 2000);
  }

  get isRunning() {
    return !!this.running;
  }

  /** Executa a coleta (todas as fontes ativas ou só uma). Chamadas concorrentes reaproveitam a execução em curso. */
  run(only?: string): Promise<CollectSummary> {
    if (this.running) return this.running;
    this.running = this.doRun(only).finally(() => (this.running = null));
    return this.running;
  }

  private async doRun(only?: string): Promise<CollectSummary> {
    const startedAt = new Date().toISOString();
    const profile = loadProfile();
    const targets = this.collectors.filter((c) => (only ? c.id === only : c.enabled));
    const sources: CollectSummary['sources'] = [];
    const newIds: string[] = [];

    for (const c of targets) {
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
      } catch (e) {
        const msg = (e as Error).message;
        this.db.finishRun(runId, false, 0, 0, msg);
        sources.push({ id: c.id, ok: false, found: 0, newCount: 0, error: msg });
        this.log.warn(`${c.name}: falhou (${msg})`);
      }
    }

    // Passo 4a: avaliação por LLM nos novos itens mais promissores
    let llmEvaluated = 0;
    if (this.llm.enabled && newIds.length) {
      const min = Number(env('LLM_MIN_KEYWORD_SCORE', '35'));
      const max = Number(env('LLM_MAX_PER_RUN', '25'));
      const candidates = this.db
        .getMany(newIds)
        .filter((i) => i.score >= min)
        .sort((a, b) => b.score - a.score)
        .slice(0, max);
      for (const it of candidates) {
        const ev = await this.llm.evaluate(it, profile);
        if (!ev) continue;
        const extra = [ev.valor && `Valor: ${ev.valor}`, ev.prazo && `Prazo: ${ev.prazo}`].filter(Boolean).join(' · ');
        this.db.setLlm(it.id, ev.nota, extra ? `${ev.resumo}\n${extra}` : ev.resumo);
        llmEvaluated++;
      }
    }

    // Passo 4b: alertas
    const toAlert = this.db
      .getMany(newIds)
      .filter((i) => !i.alertedAt && (i.llmScore ?? i.score) >= this.alerts.minScore)
      .sort((a, b) => (b.llmScore ?? b.score) - (a.llmScore ?? a.score));
    const sent = await this.alerts.send(toAlert);
    if (sent) toAlert.forEach((i) => this.db.markAlerted(i.id));

    const summary: CollectSummary = {
      startedAt, finishedAt: new Date().toISOString(), sources, newTotal: newIds.length, llmEvaluated,
      alerted: sent ? toAlert.length : 0,
    };
    this.lastSummary = summary;
    return summary;
  }

  /** Recalcula a nota por palavras-chave de todos os itens (útil depois de editar config/profile.json). */
  rescoreAll(): number {
    const profile = loadProfile();
    const ids = this.db.allIds();
    for (const it of this.db.getMany(ids)) {
      const s = keywordScore(it, profile);
      this.db.setScore(it.id, s.score, s.reasons);
    }
    return ids.length;
  }
}
