import { Injectable, OnModuleDestroy } from '@nestjs/common';
import * as fs from 'node:fs';
import * as path from 'node:path';
// node:sqlite vem embutido no Node 22.13+ (sem dependência nativa para compilar no Windows)
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { env } from '../common/config';
import { Item, ItemKind, ItemStatus, RawItem } from '../common/types';
import { CLASS_A, CLASS_B, classOf } from '../scoring/classes';

export interface ItemQuery {
  kind?: ItemKind;
  source?: string;
  status?: ItemStatus | 'ativos' | ItemStatus[];
  q?: string;
  minScore?: number;
  sort?: 'score' | 'recent' | 'deadline';
  page?: number;
  pageSize?: number;
}

export interface RunRecord {
  id: number;
  source: string;
  startedAt: string;
  finishedAt?: string;
  ok: boolean;
  found: number;
  newCount: number;
  error?: string;
}

export const now = () => new Date().toISOString();
const SELECT_ITEM = `items.*, EXISTS(SELECT 1 FROM proposals p WHERE p.item_id = items.id AND p.status = 'rascunho') has_draft`;
export const itemId = (source: string, externalId: string) =>
  createHash('sha1').update(`${source}|${externalId}`).digest('hex').slice(0, 16);

const MIGRATIONS: string[] = [
  // 1: radar original (IF NOT EXISTS: bancos criados antes das migrações continuam válidos)
  `CREATE TABLE IF NOT EXISTS items (
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      source_name TEXT NOT NULL,
      kind TEXT NOT NULL,
      external_id TEXT NOT NULL,
      title TEXT NOT NULL,
      url TEXT NOT NULL,
      description TEXT,
      company TEXT,
      budget TEXT,
      location TEXT,
      contract TEXT,
      tags TEXT NOT NULL DEFAULT '[]',
      published_at TEXT,
      deadline TEXT,
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'novo',
      notes TEXT,
      score INTEGER NOT NULL DEFAULT 0,
      score_reasons TEXT NOT NULL DEFAULT '[]',
      llm_score INTEGER,
      llm_summary TEXT,
      alerted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS ix_items_kind ON items(kind);
    CREATE INDEX IF NOT EXISTS ix_items_first_seen ON items(first_seen_at);
    CREATE TABLE IF NOT EXISTS runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source TEXT NOT NULL,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      ok INTEGER NOT NULL DEFAULT 0,
      found INTEGER NOT NULL DEFAULT 0,
      new_count INTEGER NOT NULL DEFAULT 0,
      error TEXT
    );`,
  // 2: máquina de propostas (inteligência, propostas, eventos do funil, arsenal, chave-valor)
  `ALTER TABLE items ADD COLUMN bids INTEGER;
    ALTER TABLE items ADD COLUMN status_changed_at TEXT;
    CREATE INDEX IF NOT EXISTS ix_items_status ON items(status);
    CREATE TABLE item_intel (
      item_id TEXT PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
      page_text TEXT,
      bids INTEGER,
      enriched_at TEXT,
      analysis TEXT,
      analyzed_at TEXT
    );
    CREATE TABLE proposals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
      variant TEXT NOT NULL,
      approach TEXT,
      text TEXT NOT NULL,
      price TEXT,
      timeline TEXT,
      critique TEXT,
      critique_score INTEGER,
      status TEXT NOT NULL DEFAULT 'rascunho',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      sent_at TEXT
    );
    CREATE INDEX ix_proposals_item ON proposals(item_id);
    CREATE TABLE events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      note TEXT,
      at TEXT NOT NULL
    );
    CREATE INDEX ix_events_item ON events(item_id);
    CREATE TABLE evidence (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'projeto',
      problem TEXT,
      solution TEXT,
      result TEXT,
      stack TEXT NOT NULL DEFAULT '[]',
      links TEXT NOT NULL DEFAULT '[]',
      client TEXT,
      summary_en TEXT,
      public INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);`,
  // 3: grafo de conhecimento (property graph em SQL: nós tipados + arestas com relação e peso)
  `CREATE TABLE kg_nodes (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      label TEXT NOT NULL,
      data TEXT NOT NULL DEFAULT '{}'
    );
    CREATE INDEX ix_kg_nodes_type ON kg_nodes(type);
    CREATE TABLE kg_edges (
      src TEXT NOT NULL,
      dst TEXT NOT NULL,
      rel TEXT NOT NULL,
      weight REAL NOT NULL DEFAULT 1,
      PRIMARY KEY (src, dst, rel)
    );
    CREATE INDEX ix_kg_edges_dst ON kg_edges(dst, rel);`,
  // 4: esteira de ataques (fila persistente: sobrevive a reinício e mostra o que cada job está fazendo)
  `CREATE TABLE attack_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      item_id TEXT NOT NULL,
      status TEXT NOT NULL,
      stage TEXT,
      force INTEGER NOT NULL DEFAULT 0,
      priority INTEGER NOT NULL DEFAULT 0,
      origin TEXT NOT NULL DEFAULT 'painel',
      attempts INTEGER NOT NULL DEFAULT 0,
      error TEXT,
      stages TEXT NOT NULL DEFAULT '[]',
      enqueued_at TEXT NOT NULL,
      started_at TEXT,
      finished_at TEXT
    );
    CREATE INDEX ix_attack_jobs_status ON attack_jobs(status, priority DESC, id);
    CREATE INDEX ix_attack_jobs_item ON attack_jobs(item_id, id DESC);`,
  // 5: lance estruturado da proposta (número puro, moeda do projeto, prazo em dias) para colar no campo da plataforma
  `ALTER TABLE proposals ADD COLUMN bid TEXT;`,
];

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  readonly db: DatabaseSync;

  constructor() {
    const file = env('DB_PATH', 'data/searchfreela.db');
    const full = file === ':memory:' ? file : path.resolve(__dirname, '..', '..', file);
    if (full !== ':memory:') fs.mkdirSync(path.dirname(full), { recursive: true });
    this.db = new DatabaseSync(full);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  /** Migrações versionadas: cada passo roda uma única vez (tabela schema_version). */
  private migrate() {
    this.db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)');
    const row = this.db.prepare('SELECT MAX(version) v FROM schema_version').get() as any;
    const current = Number(row?.v ?? 0);
    MIGRATIONS.forEach((sql, i) => {
      const version = i + 1;
      if (version <= current) return;
      this.db.exec('BEGIN');
      try {
        this.db.exec(sql);
        this.db.prepare('INSERT INTO schema_version (version) VALUES (?)').run(version);
        this.db.exec('COMMIT');
      } catch (e) {
        this.db.exec('ROLLBACK');
        throw e;
      }
    });
  }

  onModuleDestroy() {
    this.db.close();
  }

  /** Insere ou atualiza; devolve os ids que são novos. */
  upsert(source: string, sourceName: string, kind: ItemKind, items: RawItem[]): string[] {
    const t = now();
    const exists = this.db.prepare('SELECT 1 FROM items WHERE id = ?');
    const insert = this.db.prepare(`
      INSERT INTO items (id, source, source_name, kind, external_id, title, url, description, company, budget,
        location, contract, tags, published_at, deadline, first_seen_at, last_seen_at, bids)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const update = this.db.prepare(`
      UPDATE items SET title = ?, url = ?, description = COALESCE(?, description), company = COALESCE(?, company),
        budget = COALESCE(?, budget), location = COALESCE(?, location), contract = COALESCE(?, contract),
        tags = ?, deadline = COALESCE(?, deadline), bids = COALESCE(?, bids), last_seen_at = ? WHERE id = ?`);
    const fresh: string[] = [];
    const seen = new Set<string>();
    this.db.exec('BEGIN');
    try {
      for (const r of items) {
        if (!r.externalId || !r.title || !r.url) continue;
        const id = itemId(source, r.externalId);
        if (seen.has(id)) continue;
        seen.add(id);
        const tags = JSON.stringify((r.tags ?? []).filter(Boolean).slice(0, 15));
        const n = (v?: string) => v ?? null;
        if (exists.get(id)) {
          update.run(r.title, r.url, n(r.description), n(r.company), n(r.budget), n(r.location), n(r.contract), tags, n(r.deadline), r.bids ?? null, t, id);
        } else {
          insert.run(id, source, sourceName, kind, r.externalId, r.title, r.url, n(r.description), n(r.company), n(r.budget),
            n(r.location), n(r.contract), tags, n(r.publishedAt), n(r.deadline), t, t, r.bids ?? null);
          fresh.push(id);
        }
      }
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    return fresh;
  }

  get(id: string): Item | undefined {
    const row = this.db.prepare(`SELECT ${SELECT_ITEM} FROM items WHERE id = ?`).get(id);
    return row ? this.toItem(row) : undefined;
  }

  getMany(ids: string[]): Item[] {
    return ids.map((id) => this.get(id)).filter((x): x is Item => !!x);
  }

  setScore(id: string, score: number, reasons: string[]) {
    this.db.prepare('UPDATE items SET score = ?, score_reasons = ? WHERE id = ?').run(score, JSON.stringify(reasons), id);
  }

  setLlm(id: string, score: number, summary: string) {
    this.db.prepare('UPDATE items SET llm_score = ?, llm_summary = ? WHERE id = ?').run(score, summary, id);
  }

  markAlerted(id: string) {
    this.db.prepare('UPDATE items SET alerted_at = ? WHERE id = ?').run(now(), id);
  }

  updateUser(id: string, patch: { status?: ItemStatus; notes?: string }): Item | undefined {
    if (patch.status) {
      this.db
        .prepare('UPDATE items SET status = ?, status_changed_at = ? WHERE id = ? AND status != ?')
        .run(patch.status, now(), id, patch.status);
    }
    if (patch.notes !== undefined) this.db.prepare('UPDATE items SET notes = ? WHERE id = ?').run(patch.notes, id);
    return this.get(id);
  }

  allIds(): string[] {
    return (this.db.prepare('SELECT id FROM items').all() as any[]).map((r) => r.id);
  }

  query(q: ItemQuery): { items: Item[]; total: number } {
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (q.kind) { where.push('kind = ?'); args.push(q.kind); }
    if (q.source) { where.push('source = ?'); args.push(q.source); }
    if (q.status === 'ativos') where.push("status NOT IN ('descartado', 'perdido')");
    else if (Array.isArray(q.status)) {
      if (q.status.length) { where.push(`status IN (${q.status.map(() => '?').join(',')})`); args.push(...q.status); }
    } else if (q.status) { where.push('status = ?'); args.push(q.status); }
    if (q.minScore) { where.push('COALESCE(llm_score, score) >= ?'); args.push(q.minScore); }
    if (q.q) {
      where.push('(title LIKE ? OR description LIKE ? OR company LIKE ? OR tags LIKE ?)');
      const like = `%${q.q}%`;
      args.push(like, like, like, like);
    }
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const order =
      q.sort === 'recent' ? 'first_seen_at DESC, COALESCE(published_at, first_seen_at) DESC'
      : q.sort === 'deadline' ? "CASE WHEN deadline IS NULL OR deadline < datetime('now') THEN 1 ELSE 0 END, deadline ASC"
      : 'COALESCE(llm_score, score) DESC, first_seen_at DESC';
    const pageSize = Math.min(Math.max(q.pageSize ?? 50, 1), 200);
    const page = Math.max(q.page ?? 1, 1);
    const total = (this.db.prepare(`SELECT COUNT(*) c FROM items ${w}`).get(...args) as any).c as number;
    const rows = this.db
      .prepare(`SELECT ${SELECT_ITEM} FROM items ${w} ORDER BY ${order} LIMIT ? OFFSET ?`)
      .all(...args, pageSize, (page - 1) * pageSize);
    return { items: rows.map((r) => this.toItem(r)), total };
  }

  stats() {
    const byKind = this.db.prepare(`
      SELECT kind,
        COUNT(*) total,
        SUM(CASE WHEN first_seen_at >= datetime('now', '-1 day') THEN 1 ELSE 0 END) novos24h,
        SUM(CASE WHEN status = 'interessa' THEN 1 ELSE 0 END) interessa,
        SUM(CASE WHEN status = 'candidatado' THEN 1 ELSE 0 END) candidatado,
        SUM(CASE WHEN COALESCE(llm_score, score) >= ${CLASS_B} AND status NOT IN ('descartado', 'perdido') THEN 1 ELSE 0 END) compativeis,
        SUM(CASE WHEN COALESCE(llm_score, score) >= ${CLASS_A} AND status = 'novo' THEN 1 ELSE 0 END) classeANovos
      FROM items GROUP BY kind`).all();
    return byKind;
  }

  startRun(source: string): number {
    const r = this.db.prepare('INSERT INTO runs (source, started_at) VALUES (?, ?)').run(source, now());
    return Number(r.lastInsertRowid);
  }

  finishRun(id: number, ok: boolean, found: number, newCount: number, error?: string) {
    this.db
      .prepare('UPDATE runs SET finished_at = ?, ok = ?, found = ?, new_count = ?, error = ? WHERE id = ?')
      .run(now(), ok ? 1 : 0, found, newCount, error ?? null, id);
  }

  lastRuns(): Record<string, RunRecord> {
    const rows = this.db.prepare(`
      SELECT r.* FROM runs r JOIN (SELECT source, MAX(id) mid FROM runs GROUP BY source) x ON r.id = x.mid`).all() as any[];
    const counts = this.db.prepare('SELECT source, COUNT(*) c FROM items GROUP BY source').all() as any[];
    const out: Record<string, any> = {};
    for (const r of rows) {
      out[r.source] = {
        id: r.id, source: r.source, startedAt: r.started_at, finishedAt: r.finished_at ?? undefined,
        ok: !!r.ok, found: r.found, newCount: r.new_count, error: r.error ?? undefined,
      };
    }
    for (const c of counts) out[c.source] = { ...(out[c.source] ?? { source: c.source }), totalItems: c.c };
    return out;
  }

  private toItem(r: any): Item {
    return {
      id: r.id, source: r.source, sourceName: r.source_name, kind: r.kind, externalId: r.external_id,
      title: r.title, url: r.url, description: r.description ?? undefined, company: r.company ?? undefined,
      budget: r.budget ?? undefined, location: r.location ?? undefined, contract: r.contract ?? undefined,
      tags: JSON.parse(r.tags ?? '[]'), publishedAt: r.published_at ?? undefined, deadline: r.deadline ?? undefined,
      firstSeenAt: r.first_seen_at, lastSeenAt: r.last_seen_at, status: r.status, notes: r.notes ?? undefined,
      score: r.score, scoreReasons: JSON.parse(r.score_reasons ?? '[]'),
      llmScore: r.llm_score ?? undefined, llmSummary: r.llm_summary ?? undefined, alertedAt: r.alerted_at ?? undefined,
      bids: r.bids ?? undefined, classe: classOf(r.llm_score ?? r.score), hasDraft: !!r.has_draft,
    };
  }
}
