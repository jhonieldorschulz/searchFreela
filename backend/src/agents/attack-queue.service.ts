import { Injectable, Logger, NotFoundException, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { env } from '../common/config';
import { Item } from '../common/types';
import { DatabaseService } from '../db/database.service';
import { AttackJob, AttackOrigin, Proposal, WorkRepo } from '../db/work.repo';
import { LlmBudgetError, LlmService, LlmUnavailableError } from '../llm/llm.service';
import { AgentsService, AttackState } from './agents.service';

/** Requisições de IA que um ataque costuma gastar (estrategista + redator + crítico, às vezes 2 críticos). */
export const REQUESTS_PER_ATTACK = 4;
const MIN_REQUESTS_TO_START = 3;

export interface EnqueueResult {
  queued: AttackJob[];
  skipped: { itemId: string; motivo: string }[];
  /** Quantos ataques a cota de hoje ainda comporta, já descontando a fila. */
  cotaParaMais: number | null;
}

export interface BoardJob extends AttackJob {
  title: string;
  url: string;
  sourceName: string;
  classe: string;
  score: number;
  itemStatus: string;
  /** Posição na fila (1 = próximo). */
  position?: number;
  /** Melhor rascunho gerado, quando terminou pronto. */
  bestDraft?: { id: number; variant: string; critiqueScore?: number };
}

export interface AttackBoard {
  worker: boolean;
  concurrency: number;
  timeoutMin: number;
  running: number;
  queued: number;
  /** Motivo de a fila estar parada com jobs esperando. */
  paused: 'cota' | 'ia-desligada' | null;
  llm: { remaining: number | null; dailyLimit: number; usedToday: number; attacksLeft: number | null };
  avgSeconds: number | null;
  /** Estimativa (s) para esvaziar a fila. */
  etaSeconds: number | null;
  jobs: BoardJob[];
}

class CancelledError extends Error {
  constructor() {
    super('Cancelado por você');
  }
}
class TimeoutError extends Error {
  constructor(min: number) {
    super(`Passou de ${min} min sem terminar (modelo gratuito lento ou no limite). Tente de novo mais tarde.`);
  }
}

/**
 * Esteira de ataques: fila persistente (tabela attack_jobs) com N ataques em paralelo, timeout por job,
 * cancelamento, uma nova tentativa automática para falhas passageiras e pausa quando a cota diária acaba.
 *
 * Por que existe: disparar vários grafos de uma vez estoura o limite por minuto dos modelos gratuitos, cada
 * chamada entra em retentativas longas e tudo parece travado. Aqui cada clique só enfileira (resposta imediata)
 * e um despachante limita o paralelismo; o painel acompanha por GET /api/attacks.
 *
 * Só a API roda o despachante. O MCP e a coleta pela linha de comando sobem com ATTACK_WORKER=off: enfileiram,
 * e a API pega os jobs na próxima batida do relógio.
 */
@Injectable()
export class AttackQueueService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger(AttackQueueService.name);
  private readonly running = new Map<number, AbortController>();
  private readonly waiters = new Map<number, ((s: AttackState) => void)[]>();
  private tick?: ReturnType<typeof setInterval>;
  private paused: AttackBoard['paused'] = null;
  private closing = false;

  constructor(
    private readonly db: DatabaseService,
    private readonly repo: WorkRepo,
    private readonly agents: AgentsService,
    private readonly llm: LlmService,
  ) {}

  /** Liga o despachante só no processo dono do banco (a API). */
  get worker(): boolean {
    return env('ATTACK_WORKER', 'on') !== 'off';
  }

  /** Ataques em paralelo. Com a cota gratuita (20 req/min), 2 é o que cabe sem cair em 429 em cascata. */
  get concurrency(): number {
    const def = this.llm.dailyLimit ? '2' : '3';
    return Math.max(1, Math.min(8, Number(env('ATTACK_CONCURRENCY', def)) || 1));
  }

  get timeoutMin(): number {
    return Math.max(1, Number(env('ATTACK_TIMEOUT_MIN', '12')) || 12);
  }

  private get maxAttempts(): number {
    return Math.max(1, Number(env('ATTACK_MAX_ATTEMPTS', '2')) || 2);
  }

  onApplicationBootstrap() {
    if (!this.worker) return;
    // o processo caiu com jobs rodando: eles voltam para a fila
    for (const j of this.repo.orphanAttacks()) this.repo.requeueAttack(j.id, 'Retomado depois de reinício');
    // batida periódica: pega jobs enfileirados por outro processo e retoma quando a cota renova
    this.tick = setInterval(() => this.pump(), Number(env('ATTACK_TICK_MS', '15000')));
    this.tick.unref?.();
    this.pump();
  }

  onModuleDestroy() {
    this.closing = true;
    if (this.tick) clearInterval(this.tick);
    for (const ac of this.running.values()) ac.abort(new Error('Processo encerrando'));
  }

  // ---------- entrada ----------
  enqueue(itemIds: string[], opts: { force?: boolean; priority?: number; origin?: AttackOrigin } = {}): EnqueueResult {
    if (!this.llm.enabled) throw new LlmUnavailableError();
    const queued: AttackJob[] = [];
    const skipped: EnqueueResult['skipped'] = [];
    for (const itemId of [...new Set(itemIds)]) {
      const it = this.db.get(itemId);
      if (!it) {
        skipped.push({ itemId, motivo: 'Job não encontrado' });
        continue;
      }
      const active = this.repo.activeAttackFor(itemId);
      if (active) {
        skipped.push({ itemId, motivo: active.status === 'rodando' ? 'Já está sendo processado' : 'Já está na fila' });
        continue;
      }
      queued.push(this.repo.enqueueAttack(itemId, opts));
    }
    if (queued.length) this.log.log(`${queued.length} job(s) na esteira (${opts.origin ?? 'painel'})`);
    this.pump();
    return { queued, skipped, cotaParaMais: this.attacksLeft() };
  }

  /** Coleta: os melhores freelas novos entram na esteira com prioridade baixa (os que você escolhe passam na frente). */
  autoEnqueue(items: Item[]): number {
    if (!this.llm.enabled) return 0;
    const max = Number(env('AUTO_ATTACK_MAX', this.llm.dailyLimit ? '1' : '3'));
    const r = this.llm.remaining();
    if (r !== null && r < this.llm.reserve / 2) return 0; // guarda cota para os ataques que você escolher
    const targets = items.filter((i) => i.kind === 'freela' && i.classe === 'A' && !i.hasDraft).slice(0, max);
    if (!targets.length) return 0;
    return this.enqueue(targets.map((i) => i.id), { origin: 'auto', priority: -1 }).queued.length;
  }

  /** Enfileira e espera terminar (ferramenta atacar_job do copiloto/MCP). Sem despachante, roda direto. */
  async runAndWait(itemId: string, force = false): Promise<AttackState> {
    if (!this.worker) return this.agents.attack(itemId, force);
    const active = this.repo.activeAttackFor(itemId);
    const job = active ?? this.enqueue([itemId], { force, origin: 'copiloto', priority: 1 }).queued[0];
    if (!job) throw new Error('Não consegui colocar o job na esteira');
    const cur = this.repo.getAttack(job.id)!;
    if (!['fila', 'rodando'].includes(cur.status)) return this.toState(cur);
    return new Promise((resolve) => this.waiters.set(job.id, [...(this.waiters.get(job.id) ?? []), resolve]));
  }

  cancel(jobId: number): AttackJob {
    const job = this.mustJob(jobId);
    if (job.status === 'fila') {
      this.repo.finishAttack(job.id, 'cancelado', 'Cancelado por você');
      this.settle(job.id);
    } else if (job.status === 'rodando') {
      this.running.get(job.id)?.abort(new CancelledError());
      // o despachante grava o estado final; aqui já marca para o painel não esperar o nó em voo terminar
      this.repo.finishAttack(job.id, 'cancelado', 'Cancelado por você');
    }
    return this.repo.getAttack(job.id)!;
  }

  /** Nova tentativa. "ignorado" volta forçado: você decidiu que vale escrever mesmo assim. */
  retry(jobId: number): EnqueueResult {
    const job = this.mustJob(jobId);
    if (['fila', 'rodando'].includes(job.status)) return { queued: [], skipped: [{ itemId: job.itemId, motivo: 'Ainda ativo' }], cotaParaMais: this.attacksLeft() };
    return this.enqueue([job.itemId], { force: job.force || job.status === 'ignorado', origin: job.origin, priority: 1 });
  }

  /** Cancela tudo o que ainda está na fila (os que estão rodando seguem). */
  cancelQueued(): number {
    let n = 0;
    for (const j of this.repo.listAttacks(new Date().toISOString())) {
      if (j.status !== 'fila') continue;
      this.repo.finishAttack(j.id, 'cancelado', 'Fila esvaziada');
      this.settle(j.id);
      n++;
    }
    return n;
  }

  clearFinished(): number {
    return this.repo.clearFinishedAttacks();
  }

  // ---------- leitura ----------
  /** Estado do último ataque de um item, no formato que o dossiê já usava. */
  stateFor(itemId: string): AttackState | null {
    const j = this.repo.latestAttack(itemId);
    return j ? this.toState(j) : null;
  }

  board(hours = 24): AttackBoard {
    const since = new Date(Date.now() - hours * 3600000).toISOString();
    const jobs = this.repo.listAttacks(since);
    let pos = 0;
    const out: BoardJob[] = [];
    for (const j of jobs) {
      const it = this.db.get(j.itemId);
      if (!it) continue;
      const best = j.status === 'pronto' ? this.bestDraft(this.repo.proposalsFor(j.itemId)) : undefined;
      out.push({
        ...j, title: it.title, url: it.url, sourceName: it.sourceName, classe: it.classe, score: it.llmScore ?? it.score,
        itemStatus: it.status, position: j.status === 'fila' ? ++pos : undefined,
        bestDraft: best && { id: best.id, variant: best.variant, critiqueScore: best.critiqueScore },
      });
    }
    const running = out.filter((j) => j.status === 'rodando').length;
    const queued = pos;
    const avg = this.repo.avgAttackSeconds();
    const st = this.llm.status();
    return {
      worker: this.worker, concurrency: this.concurrency, timeoutMin: this.timeoutMin, running, queued,
      paused: queued ? this.pauseReason() : null,
      llm: { remaining: st.remaining, dailyLimit: st.dailyLimit, usedToday: st.usedToday, attacksLeft: this.attacksLeft() },
      avgSeconds: avg,
      etaSeconds: avg && (queued + running) ? Math.round(Math.ceil((queued + running) / this.concurrency) * avg) : null,
      jobs: out,
    };
  }

  // ---------- despachante ----------
  private pauseReason(): AttackBoard['paused'] {
    if (!this.llm.enabled) return 'ia-desligada';
    const r = this.llm.remaining();
    return r !== null && r < MIN_REQUESTS_TO_START ? 'cota' : null;
  }

  /** Quantos ataques a cota ainda paga, descontando os que já estão na esteira. */
  private attacksLeft(): number | null {
    const r = this.llm.remaining();
    if (r === null) return null;
    const active = this.repo.listAttacks(new Date().toISOString()).filter((j) => j.status === 'fila').length;
    return Math.max(0, Math.floor(r / REQUESTS_PER_ATTACK) - active);
  }

  /** Começa quantos jobs couberem. Não espera ninguém: cada ataque corre solto e chama pump() ao terminar. */
  pump() {
    if (!this.worker || this.closing) return;
    while (this.running.size < this.concurrency) {
      this.paused = this.pauseReason();
      if (this.paused) {
        if (this.repo.nextQueuedAttack()) this.log.warn(`Esteira pausada: ${this.paused === 'cota' ? 'cota diária de IA esgotada' : 'IA desligada'}`);
        return;
      }
      const job = this.repo.nextQueuedAttack();
      if (!job) return;
      this.repo.markAttackRunning(job.id);
      const ac = new AbortController();
      this.running.set(job.id, ac);
      void this.execute(job, ac);
    }
  }

  private async execute(job: AttackJob, ac: AbortController) {
    const timer = setTimeout(() => ac.abort(new TimeoutError(this.timeoutMin)), this.timeoutMin * 60000);
    timer.unref?.();
    // a corrida garante que o job sai de "rodando" no timeout mesmo se um nó ficar preso numa chamada de rede
    const aborted = new Promise<never>((_, reject) => {
      ac.signal.addEventListener('abort', () => reject(ac.signal.reason ?? new CancelledError()), { once: true });
    });
    try {
      const res = await Promise.race([
        this.agents.attack(job.itemId, job.force, {
          signal: ac.signal,
          throwOnError: true,
          onStage: (stage) => this.repo.setAttackStage(job.id, stage),
        }),
        aborted,
      ]);
      if (this.repo.getAttack(job.id)?.status === 'rodando') this.repo.finishAttack(job.id, res.stage === 'ignorado' ? 'ignorado' : 'pronto');
    } catch (e) {
      this.fail(job, ac.signal.reason ?? e);
    } finally {
      clearTimeout(timer);
      this.running.delete(job.id);
      this.settle(job.id);
      this.pump();
    }
  }

  private fail(job: AttackJob, e: unknown) {
    const err = e instanceof Error ? e : new Error(String(e));
    if (err instanceof CancelledError || this.repo.getAttack(job.id)?.status === 'cancelado') {
      this.repo.finishAttack(job.id, 'cancelado', 'Cancelado por você');
      return;
    }
    // API desligando: o job volta para a fila e roda de novo na próxima partida
    if (this.closing) {
      this.repo.requeueAttack(job.id, 'Retomado depois de reinício');
      return;
    }
    const cur = this.repo.getAttack(job.id)!;
    // falha passageira (429 upstream, rede, timeout) volta para a fila uma vez; cota e configuração, não
    const permanent = err instanceof LlmBudgetError || err instanceof LlmUnavailableError || err instanceof NotFoundException;
    if (!permanent && cur.attempts < this.maxAttempts) {
      this.log.warn(`Ataque ${job.id} (${job.itemId}) falhou, nova tentativa: ${err.message}`);
      this.repo.requeueAttack(job.id, `Tentativa ${cur.attempts} falhou: ${err.message}`);
      return;
    }
    this.log.warn(`Ataque ${job.id} (${job.itemId}) falhou: ${err.message}`);
    this.repo.finishAttack(job.id, 'erro', err.message);
  }

  /** Avisa quem espera (runAndWait) quando o job chega a um estado final. */
  private settle(jobId: number) {
    const j = this.repo.getAttack(jobId);
    if (!j || ['fila', 'rodando'].includes(j.status)) return;
    const ws = this.waiters.get(jobId);
    if (!ws) return;
    this.waiters.delete(jobId);
    const st = this.toState(j);
    for (const w of ws) w(st);
  }

  private toState(j: AttackJob): AttackState {
    const stage = (j.status === 'rodando' ? (j.stage ?? 'batedor') : j.status) as AttackState['stage'];
    let position: number | undefined;
    if (j.status === 'fila') {
      const ahead = this.repo.listAttacks(new Date().toISOString()).filter((x) => x.status === 'fila');
      position = ahead.findIndex((x) => x.id === j.id) + 1 || undefined;
    }
    return {
      stage, jobId: j.id, position, error: j.error,
      startedAt: j.startedAt ?? j.enqueuedAt,
      finishedAt: ['fila', 'rodando'].includes(j.status) ? undefined : j.finishedAt,
    };
  }

  private bestDraft(ps: Proposal[]) {
    return ps.filter((p) => p.status === 'rascunho').sort((a, b) => (b.critiqueScore ?? 0) - (a.critiqueScore ?? 0))[0];
  }

  private mustJob(id: number) {
    const j = this.repo.getAttack(id);
    if (!j) throw new NotFoundException('Job da esteira não encontrado');
    return j;
  }
}
