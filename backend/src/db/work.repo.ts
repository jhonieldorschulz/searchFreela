import { Injectable } from '@nestjs/common';
import { DatabaseService, now } from './database.service';
import { Bid, fitBid } from '../agents/budget';

export type ProposalStatus = 'rascunho' | 'enviada' | 'descartada';
export type EventType = 'enviada' | 'visualizada' | 'respondida' | 'entrevista' | 'ganho' | 'perdido' | 'followup' | 'nota';
export const EVENT_TYPES: EventType[] = ['enviada', 'visualizada', 'respondida', 'entrevista', 'ganho', 'perdido', 'followup', 'nota'];

export interface Proposal {
  id: number;
  itemId: string;
  variant: string;
  approach?: string;
  text: string;
  price?: string;
  timeline?: string;
  critique?: { nota: number; problemas: string[]; pontosFortes: string[] };
  critiqueScore?: number;
  /** Lance para os campos da plataforma: valor puro na moeda do projeto e prazo em dias. */
  bid?: Bid;
  status: ProposalStatus;
  createdAt: string;
  updatedAt: string;
  sentAt?: string;
}

export interface ItemEvent {
  id: number;
  itemId: string;
  type: EventType;
  note?: string;
  at: string;
}

export interface Intel {
  itemId: string;
  pageText?: string;
  bids?: number;
  enrichedAt?: string;
  analysis?: any;
  analyzedAt?: string;
}

export interface Evidence {
  id: number;
  title: string;
  type: 'projeto' | 'experiencia' | 'aula' | 'pesquisa' | 'repo';
  problem?: string;
  solution?: string;
  result?: string;
  stack: string[];
  links: string[];
  client?: string;
  summaryEn?: string;
  public: boolean;
  createdAt: string;
  updatedAt: string;
}

/** fila → rodando → pronto | ignorado | erro | cancelado */
export type AttackJobStatus = 'fila' | 'rodando' | 'pronto' | 'ignorado' | 'erro' | 'cancelado';
export type AttackOrigin = 'painel' | 'auto' | 'copiloto';

export interface AttackJob {
  id: number;
  itemId: string;
  status: AttackJobStatus;
  /** Nó do grafo em execução (batedor, estrategista, redator, critico). */
  stage?: string;
  force: boolean;
  priority: number;
  origin: AttackOrigin;
  attempts: number;
  error?: string;
  /** Linha do tempo dos nós desta tentativa. */
  stages: { stage: string; at: string }[];
  enqueuedAt: string;
  startedAt?: string;
  finishedAt?: string;
}

export type EvidenceInput =Partial<Omit<Evidence, 'id' | 'createdAt' | 'updatedAt'>> & { title: string };

const j = (v: unknown) => JSON.stringify(v ?? []);
const p = <T>(v: string | null | undefined, fb: T): T => {
  if (!v) return fb;
  try {
    return JSON.parse(v) as T;
  } catch {
    return fb;
  }
};

/** Persistência do que vem depois da descoberta: inteligência, propostas, funil e arsenal. */
@Injectable()
export class WorkRepo {
  constructor(private readonly base: DatabaseService) {}

  private get db() {
    return this.base.db;
  }

  // ---------- inteligência por item ----------
  getIntel(itemId: string): Intel | undefined {
    const r = this.db.prepare('SELECT * FROM item_intel WHERE item_id = ?').get(itemId) as any;
    if (!r) return undefined;
    return {
      itemId: r.item_id, pageText: r.page_text ?? undefined, bids: r.bids ?? undefined, enrichedAt: r.enriched_at ?? undefined,
      analysis: p(r.analysis, undefined), analyzedAt: r.analyzed_at ?? undefined,
    };
  }

  saveEnrichment(itemId: string, pageText: string | null, bids: number | null) {
    this.db.prepare(`
      INSERT INTO item_intel (item_id, page_text, bids, enriched_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(item_id) DO UPDATE SET page_text = COALESCE(excluded.page_text, page_text),
        bids = COALESCE(excluded.bids, bids), enriched_at = excluded.enriched_at`).run(itemId, pageText, bids, now());
    if (bids !== null) this.db.prepare('UPDATE items SET bids = ? WHERE id = ?').run(bids, itemId);
  }

  saveAnalysis(itemId: string, analysis: unknown) {
    this.db.prepare(`
      INSERT INTO item_intel (item_id, analysis, analyzed_at) VALUES (?, ?, ?)
      ON CONFLICT(item_id) DO UPDATE SET analysis = excluded.analysis, analyzed_at = excluded.analyzed_at`)
      .run(itemId, JSON.stringify(analysis), now());
  }

  // ---------- propostas ----------
  private toProposal(r: any): Proposal {
    return {
      id: r.id, itemId: r.item_id, variant: r.variant, approach: r.approach ?? undefined, text: r.text,
      price: r.price ?? undefined, timeline: r.timeline ?? undefined, critique: p(r.critique, undefined),
      // propostas antigas não têm o lance estruturado: deriva do texto do preço
      bid: p<Bid | undefined>(r.bid, undefined) ?? fitBid({ text: r.price, timeline: r.timeline }, null) ?? undefined,
      critiqueScore: r.critique_score ?? undefined, status: r.status, createdAt: r.created_at, updatedAt: r.updated_at,
      sentAt: r.sent_at ?? undefined,
    };
  }

  proposalsFor(itemId: string): Proposal[] {
    return (this.db.prepare("SELECT * FROM proposals WHERE item_id = ? AND status != 'descartada' ORDER BY variant ASC, id DESC").all(itemId) as any[])
      .map((r) => this.toProposal(r));
  }

  getProposal(id: number): Proposal | undefined {
    const r = this.db.prepare('SELECT * FROM proposals WHERE id = ?').get(id);
    return r ? this.toProposal(r) : undefined;
  }

  /** Substitui os rascunhos de um item por uma nova leva (propostas enviadas ficam). */
  replaceDrafts(itemId: string, drafts: Omit<Proposal, 'id' | 'itemId' | 'status' | 'createdAt' | 'updatedAt'>[]) {
    const t = now();
    this.db.exec('BEGIN');
    try {
      this.db.prepare("UPDATE proposals SET status = 'descartada', updated_at = ? WHERE item_id = ? AND status = 'rascunho'").run(t, itemId);
      const ins = this.db.prepare(`
        INSERT INTO proposals (item_id, variant, approach, text, price, timeline, critique, critique_score, bid, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'rascunho', ?, ?)`);
      for (const d of drafts) {
        ins.run(itemId, d.variant, d.approach ?? null, d.text, d.price ?? null, d.timeline ?? null,
          d.critique ? JSON.stringify(d.critique) : null, d.critiqueScore ?? null, d.bid ? JSON.stringify(d.bid) : null, t, t);
      }
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    return this.proposalsFor(itemId);
  }

  updateProposal(id: number, patch: { text?: string; price?: string; timeline?: string; status?: ProposalStatus; bid?: Partial<Pick<Bid, 'amount' | 'days'>> }) {
    const cur = this.getProposal(id);
    if (!cur) return undefined;
    const bid = patch.bid && cur.bid ? { ...cur.bid, ...patch.bid, adjusted: undefined } : cur.bid;
    this.db.prepare('UPDATE proposals SET text = ?, price = ?, timeline = ?, status = ?, bid = ?, updated_at = ? WHERE id = ?').run(
      patch.text ?? cur.text, patch.price ?? cur.price ?? null, patch.timeline ?? cur.timeline ?? null,
      patch.status ?? cur.status, bid ? JSON.stringify(bid) : null, now(), id,
    );
    return this.getProposal(id);
  }

  markSent(id: number) {
    const t = now();
    this.db.prepare("UPDATE proposals SET status = 'enviada', sent_at = ?, updated_at = ? WHERE id = ?").run(t, t, id);
    // as outras variantes em rascunho do mesmo item deixam de valer
    const prop = this.getProposal(id);
    if (prop) {
      this.db.prepare("UPDATE proposals SET status = 'descartada', updated_at = ? WHERE item_id = ? AND id != ? AND status = 'rascunho'")
        .run(t, prop.itemId, id);
    }
    return prop;
  }

  /** Propostas que geraram resposta: viram exemplos (few-shot) para o redator. */
  winningExamples(limit = 2): { title: string; text: string }[] {
    return (this.db.prepare(`
      SELECT i.title, p.text FROM proposals p JOIN items i ON i.id = p.item_id
      WHERE p.status = 'enviada' AND EXISTS (
        SELECT 1 FROM events e WHERE e.item_id = p.item_id AND e.type IN ('respondida', 'entrevista', 'ganho'))
      ORDER BY p.sent_at DESC LIMIT ?`).all(limit) as any[]).map((r) => ({ title: r.title, text: r.text }));
  }

  // ---------- eventos do funil ----------
  addEvent(itemId: string, type: EventType, note?: string): ItemEvent {
    const t = now();
    const r = this.db.prepare('INSERT INTO events (item_id, type, note, at) VALUES (?, ?, ?, ?)').run(itemId, type, note ?? null, t);
    return { id: Number(r.lastInsertRowid), itemId, type, note, at: t };
  }

  eventsFor(itemId: string): ItemEvent[] {
    return (this.db.prepare('SELECT * FROM events WHERE item_id = ? ORDER BY at DESC').all(itemId) as any[]).map((r) => ({
      id: r.id, itemId: r.item_id, type: r.type, note: r.note ?? undefined, at: r.at,
    }));
  }

  /** Itens candidatados sem resposta, com dias desde o envio e desde o último follow-up. */
  followupsDue(): { itemId: string; title: string; url: string; sourceName: string; sentAt: string; daysSinceSent: number; followups: number }[] {
    return (this.db.prepare(`
      SELECT i.id item_id, i.title, i.url, i.source_name, MAX(p.sent_at) sent_at,
        (SELECT COUNT(*) FROM events e WHERE e.item_id = i.id AND e.type = 'followup') followups,
        (SELECT MAX(at) FROM events e WHERE e.item_id = i.id AND e.type = 'followup') last_followup
      FROM items i JOIN proposals p ON p.item_id = i.id AND p.status = 'enviada'
      WHERE i.status = 'candidatado'
      GROUP BY i.id`).all() as any[])
      .map((r) => {
        const ref = r.last_followup ?? r.sent_at;
        return {
          itemId: r.item_id, title: r.title, url: r.url, sourceName: r.source_name, sentAt: r.sent_at,
          daysSinceSent: Math.floor((Date.now() - new Date(ref).getTime()) / 86400000), followups: r.followups,
        };
      })
      // D+2 para o 1º follow-up, D+5 para o 2º; depois disso, deixa quieto
      .filter((f) => (f.followups === 0 && f.daysSinceSent >= 2) || (f.followups === 1 && f.daysSinceSent >= 3));
  }

  // ---------- funil / metas ----------
  funnel(days = 30) {
    const since = new Date(Date.now() - days * 86400000).toISOString();
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const count = (sql: string, ...a: (string | number)[]) => Number((this.db.prepare(sql).get(...a) as any).c ?? 0);
    const reached = (types: string[]) => count(`
      SELECT COUNT(DISTINCT e.item_id) c FROM events e JOIN proposals p ON p.item_id = e.item_id AND p.status = 'enviada'
      WHERE p.sent_at >= ? AND e.type IN (${types.map(() => '?').join(',')})`, since, ...types);
    const sent = count("SELECT COUNT(DISTINCT item_id) c FROM proposals WHERE status = 'enviada' AND sent_at >= ?", since);
    const bySource = (this.db.prepare(`
      SELECT i.source_name source, COUNT(DISTINCT p.item_id) sent,
        COUNT(DISTINCT CASE WHEN e.type IN ('respondida','entrevista','ganho') THEN p.item_id END) replied,
        COUNT(DISTINCT CASE WHEN e.type = 'ganho' THEN p.item_id END) won
      FROM proposals p JOIN items i ON i.id = p.item_id LEFT JOIN events e ON e.item_id = p.item_id
      WHERE p.status = 'enviada' AND p.sent_at >= ? GROUP BY i.source_name ORDER BY sent DESC`).all(since) as any[]);
    const byVariant = (this.db.prepare(`
      SELECT p.variant, COUNT(DISTINCT p.item_id) sent,
        COUNT(DISTINCT CASE WHEN e.type IN ('respondida','entrevista','ganho') THEN p.item_id END) replied
      FROM proposals p LEFT JOIN events e ON e.item_id = p.item_id
      WHERE p.status = 'enviada' AND p.sent_at >= ? GROUP BY p.variant`).all(since) as any[]);
    return {
      days,
      sentToday: count("SELECT COUNT(DISTINCT item_id) c FROM proposals WHERE status = 'enviada' AND sent_at >= ?", startOfDay.toISOString()),
      sent,
      viewed: reached(['visualizada', 'respondida', 'entrevista', 'ganho']),
      replied: reached(['respondida', 'entrevista', 'ganho']),
      interviews: reached(['entrevista', 'ganho']),
      won: reached(['ganho']),
      drafts: count("SELECT COUNT(DISTINCT p.item_id) c FROM proposals p JOIN items i ON i.id = p.item_id WHERE p.status = 'rascunho' AND i.status NOT IN ('descartado','perdido','candidatado','conversa','ganho')"),
      bySource: bySource.map((r) => ({ source: r.source, sent: r.sent, replied: r.replied, won: r.won })),
      byVariant: byVariant.map((r) => ({ variant: r.variant, sent: r.sent, replied: r.replied })),
    };
  }

  /** Dados crus para a retrospectiva semanal. */
  recentOutcomes(days = 30) {
    const since = new Date(Date.now() - days * 86400000).toISOString();
    return (this.db.prepare(`
      SELECT i.title, i.source_name, i.budget, i.bids, COALESCE(i.llm_score, i.score) nota, i.status,
        p.variant, p.approach, p.price, substr(p.text, 1, 600) trecho, p.sent_at,
        (SELECT group_concat(e.type || COALESCE(': ' || e.note, ''), ' | ') FROM events e WHERE e.item_id = i.id) eventos
      FROM proposals p JOIN items i ON i.id = p.item_id
      WHERE p.status = 'enviada' AND p.sent_at >= ? ORDER BY p.sent_at DESC LIMIT 60`).all(since) as any[]);
  }

  // ---------- arsenal (evidências reais de competência) ----------
  private toEvidence(r: any): Evidence {
    return {
      id: r.id, title: r.title, type: r.type, problem: r.problem ?? undefined, solution: r.solution ?? undefined,
      result: r.result ?? undefined, stack: p(r.stack, []), links: p(r.links, []), client: r.client ?? undefined,
      summaryEn: r.summary_en ?? undefined, public: !!r.public, createdAt: r.created_at, updatedAt: r.updated_at,
    };
  }

  listEvidence(): Evidence[] {
    return (this.db.prepare('SELECT * FROM evidence ORDER BY updated_at DESC').all() as any[]).map((r) => this.toEvidence(r));
  }

  getEvidence(id: number): Evidence | undefined {
    const r = this.db.prepare('SELECT * FROM evidence WHERE id = ?').get(id);
    return r ? this.toEvidence(r) : undefined;
  }

  createEvidence(e: EvidenceInput): Evidence {
    const t = now();
    const r = this.db.prepare(`
      INSERT INTO evidence (title, type, problem, solution, result, stack, links, client, summary_en, public, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      e.title, e.type ?? 'projeto', e.problem ?? null, e.solution ?? null, e.result ?? null, j(e.stack), j(e.links),
      e.client ?? null, e.summaryEn ?? null, e.public === false ? 0 : 1, t, t,
    );
    return this.getEvidence(Number(r.lastInsertRowid))!;
  }

  updateEvidence(id: number, e: Partial<EvidenceInput>): Evidence | undefined {
    const cur = this.getEvidence(id);
    if (!cur) return undefined;
    const m = { ...cur, ...e };
    this.db.prepare(`
      UPDATE evidence SET title = ?, type = ?, problem = ?, solution = ?, result = ?, stack = ?, links = ?, client = ?,
        summary_en = ?, public = ?, updated_at = ? WHERE id = ?`).run(
      m.title, m.type, m.problem ?? null, m.solution ?? null, m.result ?? null, j(m.stack), j(m.links), m.client ?? null,
      m.summaryEn ?? null, m.public ? 1 : 0, now(), id,
    );
    return this.getEvidence(id);
  }

  deleteEvidence(id: number) {
    return this.db.prepare('DELETE FROM evidence WHERE id = ?').run(id).changes > 0;
  }

  /** Tags pedidas pelos jobs freela de classe A/B dos últimos 60 dias (para o relatório de lacunas). */
  demandedTags(minScore: number): { tag: string; count: number }[] {
    const since = new Date(Date.now() - 60 * 86400000).toISOString();
    const rows = this.db.prepare(`
      SELECT tags FROM items WHERE kind = 'freela' AND first_seen_at >= ? AND COALESCE(llm_score, score) >= ?`).all(since, minScore) as any[];
    const counts = new Map<string, number>();
    for (const r of rows) for (const t of p<string[]>(r.tags, [])) {
      const k = t.trim().toLowerCase();
      if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    return [...counts.entries()].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count);
  }

  // ---------- esteira de ataques ----------
  private toAttackJob(r: any): AttackJob {
    return {
      id: r.id, itemId: r.item_id, status: r.status, stage: r.stage ?? undefined, force: !!r.force, priority: r.priority,
      origin: r.origin, attempts: r.attempts, error: r.error ?? undefined, stages: p(r.stages, []),
      enqueuedAt: r.enqueued_at, startedAt: r.started_at ?? undefined, finishedAt: r.finished_at ?? undefined,
    };
  }

  enqueueAttack(itemId: string, opts: { force?: boolean; priority?: number; origin?: AttackOrigin } = {}): AttackJob {
    const r = this.db.prepare(`
      INSERT INTO attack_jobs (item_id, status, force, priority, origin, enqueued_at) VALUES (?, 'fila', ?, ?, ?, ?)`)
      .run(itemId, opts.force ? 1 : 0, opts.priority ?? 0, opts.origin ?? 'painel', now());
    return this.getAttack(Number(r.lastInsertRowid))!;
  }

  getAttack(id: number): AttackJob | undefined {
    const r = this.db.prepare('SELECT * FROM attack_jobs WHERE id = ?').get(id);
    return r ? this.toAttackJob(r) : undefined;
  }

  /** Último job da esteira para o item (o dossiê mostra o estado dele). */
  latestAttack(itemId: string): AttackJob | undefined {
    const r = this.db.prepare('SELECT * FROM attack_jobs WHERE item_id = ? ORDER BY id DESC LIMIT 1').get(itemId);
    return r ? this.toAttackJob(r) : undefined;
  }

  activeAttackFor(itemId: string): AttackJob | undefined {
    const r = this.db.prepare("SELECT * FROM attack_jobs WHERE item_id = ? AND status IN ('fila','rodando') ORDER BY id DESC LIMIT 1").get(itemId);
    return r ? this.toAttackJob(r) : undefined;
  }

  /** Próximo da fila: maior prioridade primeiro, depois ordem de chegada. */
  nextQueuedAttack(): AttackJob | undefined {
    const r = this.db.prepare("SELECT * FROM attack_jobs WHERE status = 'fila' ORDER BY priority DESC, id ASC LIMIT 1").get();
    return r ? this.toAttackJob(r) : undefined;
  }

  /** Ativos (fila e rodando) + terminados desde `since`, mais recentes primeiro. */
  listAttacks(since: string, limit = 120): AttackJob[] {
    return (this.db.prepare(`
      SELECT * FROM attack_jobs WHERE status IN ('fila','rodando') OR COALESCE(finished_at, enqueued_at) >= ?
      ORDER BY CASE status WHEN 'rodando' THEN 0 WHEN 'fila' THEN 1 ELSE 2 END, priority DESC,
        CASE WHEN status IN ('fila','rodando') THEN id END ASC, finished_at DESC LIMIT ?`).all(since, limit) as any[])
      .map((r) => this.toAttackJob(r));
  }

  markAttackRunning(id: number) {
    const t = now();
    this.db.prepare(`UPDATE attack_jobs SET status = 'rodando', stage = 'batedor', started_at = ?, finished_at = NULL,
      attempts = attempts + 1, stages = ? WHERE id = ?`).run(t, JSON.stringify([{ stage: 'batedor', at: t }]), id);
  }

  setAttackStage(id: number, stage: string) {
    const cur = this.getAttack(id);
    if (!cur || cur.status !== 'rodando') return;
    const stages = [...cur.stages, { stage, at: now() }];
    this.db.prepare('UPDATE attack_jobs SET stage = ?, stages = ? WHERE id = ?').run(stage, JSON.stringify(stages), id);
  }

  finishAttack(id: number, status: AttackJobStatus, error?: string) {
    this.db.prepare('UPDATE attack_jobs SET status = ?, error = ?, finished_at = ? WHERE id = ?').run(status, error ?? null, now(), id);
  }

  /** Volta para a fila (nova tentativa ou recuperação depois de reinício). */
  requeueAttack(id: number, note?: string) {
    this.db.prepare("UPDATE attack_jobs SET status = 'fila', stage = NULL, error = ?, started_at = NULL, finished_at = NULL WHERE id = ?")
      .run(note ?? null, id);
  }

  /** Jobs que estavam rodando quando o processo caiu. */
  orphanAttacks(): AttackJob[] {
    return (this.db.prepare("SELECT * FROM attack_jobs WHERE status = 'rodando'").all() as any[]).map((r) => this.toAttackJob(r));
  }

  /** Tempo médio (s) de um ataque concluído nos últimos 7 dias, para estimar a fila. */
  avgAttackSeconds(): number | null {
    const r = this.db.prepare(`
      SELECT AVG((julianday(finished_at) - julianday(started_at)) * 86400) s FROM attack_jobs
      WHERE status IN ('pronto','ignorado') AND started_at IS NOT NULL AND finished_at >= ?`)
      .get(new Date(Date.now() - 7 * 86400000).toISOString()) as any;
    return r?.s ? Math.round(r.s) : null;
  }

  /** Apaga da lista os terminados (o histórico das propostas fica nas tabelas próprias). */
  clearFinishedAttacks(): number {
    return Number(this.db.prepare("DELETE FROM attack_jobs WHERE status IN ('pronto','ignorado','erro','cancelado')").run().changes);
  }

  /** Itens com rascunho pronto para revisar e enviar, os mais promissores primeiro. */
  readyToSend(): { itemId: string; proposals: Proposal[] }[] {
    const ids = (this.db.prepare(`
      SELECT p.item_id, MAX(COALESCE(p.critique_score, 0)) best, COALESCE(i.llm_score, i.score) nota
      FROM proposals p JOIN items i ON i.id = p.item_id
      WHERE p.status = 'rascunho' AND i.status IN ('novo','interessa')
      GROUP BY p.item_id ORDER BY nota DESC, best DESC`).all() as any[]).map((r) => r.item_id as string);
    return ids.map((itemId) => ({
      itemId,
      proposals: this.proposalsFor(itemId).filter((x) => x.status === 'rascunho')
        .sort((a, b) => (b.critiqueScore ?? 0) - (a.critiqueScore ?? 0)),
    }));
  }

  // ---------- chave-valor ----------
  getKv<T>(key: string): T | undefined {
    const r = this.db.prepare('SELECT value FROM kv WHERE key = ?').get(key) as any;
    return r ? p<T | undefined>(r.value, undefined) : undefined;
  }

  setKv(key: string, value: unknown) {
    this.db.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, JSON.stringify(value));
  }
}
