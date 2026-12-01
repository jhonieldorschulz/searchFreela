import { Injectable, Logger } from '@nestjs/common';
import { Item } from '../common/types';
import { DatabaseService } from '../db/database.service';
import { Evidence, WorkRepo } from '../db/work.repo';
import { CLASS_A } from '../scoring/classes';
import { ProfileService } from '../scoring/profile.service';
import { SkillVocabulary } from './skills';

/**
 * Grafo de conhecimento do searchFreela (property graph guardado no SQLite):
 *
 *   (me) ─HAS_SKILL→ (skill) ←REQUIRES─ (job) ─POSTED_ON→ (platform)
 *                       ↑  ╲                 ╲─POSTED_BY→ (client)
 *              PROVES ──┘   CO_OCCURS (skill ↔ skill, peso = nº de jobs que pedem as duas)
 *          (evidence)
 *
 * Usos: GraphRAG (provas do Arsenal mais relevantes para um job, inclusive por skills vizinhas),
 * jobs parecidos (2 saltos job→skill←job), mapa do terreno (demanda × concorrência × sua prova)
 * e nichos (comunidades por propagação de rótulos no grafo de co-ocorrência).
 */

export type NodeType = 'me' | 'job' | 'skill' | 'evidence' | 'platform' | 'client';
export type Rel = 'REQUIRES' | 'POSTED_ON' | 'POSTED_BY' | 'PROVES' | 'HAS_SKILL' | 'CO_OCCURS';

export interface GNode { id: string; type: NodeType; label: string; data: Record<string, any> }
export interface GEdge { src: string; dst: string; rel: Rel; weight: number }

export type Terreno = 'favoravel' | 'fortificar' | 'reconhecer' | 'evitar';
export interface TerrainRow {
  skill: string;
  demanda: number;
  classeA: number;
  mediaPropostas: number | null;
  provas: number;
  declarada: 'forte' | 'media' | null;
  enviadas: number;
  respostas: number;
  ganhos: number;
  oportunidade: number;
  terreno: Terreno;
}

export interface EvidenceHit { id: number; title: string; score: number; via: string[] }
export interface SimilarJob { id: string; title: string; source: string; status: string; score: number | null; shared: string[] }
export interface Niche { nome: string; skills: string[]; demanda: number; mediaPropostas: number | null; aderencia: number }

const sk = (s: string) => `skill:${s}`;
const jb = (id: string) => `job:${id}`;
const ev = (id: number) => `ev:${id}`;
const MAX_SKILLS_PER_JOB = 12;
const WINDOW_DAYS = 120;
const STALE_MS = 30 * 60 * 1000;

@Injectable()
export class KnowledgeGraphService {
  private readonly log = new Logger(KnowledgeGraphService.name);
  private dirty = true;
  private builtAt = 0;
  private builtFrom = '';
  private vocab: SkillVocabulary | null = null;

  constructor(
    private readonly db: DatabaseService,
    private readonly repo: WorkRepo,
    private readonly profiles: ProfileService,
  ) {}

  private get sql() {
    return this.db.db;
  }

  /** Marca o grafo para reconstrução (nova coleta, prova ou perfil alterado). */
  invalidate() {
    this.dirty = true;
  }

  /**
   * Reconstrói só quando os dados de origem mudaram (impressão digital barata). Funciona também entre
   * processos: o servidor MCP e a API compartilham o mesmo banco.
   */
  ensure() {
    if (this.dirty || Date.now() - this.builtAt > STALE_MS || this.fingerprint() !== this.builtFrom) this.rebuild();
  }

  private fingerprint(): string {
    const a = this.sql.prepare(`SELECT COUNT(*) c, MAX(first_seen_at) f, MAX(status_changed_at) s FROM items WHERE kind = 'freela'`).get() as any;
    const b = this.sql.prepare('SELECT COUNT(*) c, MAX(updated_at) u FROM evidence').get() as any;
    const p = this.sql.prepare(`SELECT length(value) l FROM kv WHERE key = 'profile'`).get() as any;
    return [a.c, a.f, a.s, b.c, b.u, p?.l ?? 0].join('|');
  }

  // ---------- extração (texto → skills) ----------
  vocabulary(): SkillVocabulary {
    if (this.vocab) return this.vocab;
    const p = this.profiles.get();
    const tags = (this.sql.prepare(`SELECT DISTINCT value t FROM items, json_each(items.tags) WHERE kind = 'freela'`).all() as any[])
      .map((r) => String(r.t)).filter((t) => t.length >= 2 && t.length <= 40);
    this.vocab = new SkillVocabulary([...p.skills.fortes, ...p.skills.medias, ...tags]);
    return this.vocab;
  }

  jobSkills(item: Pick<Item, 'title' | 'description' | 'tags'>, pageText?: string | null): string[] {
    const v = this.vocabulary();
    const fromTags = item.tags.map((t) => v.canonical(t));
    const fromText = v.extract(`${item.title}\n${item.description ?? ''}\n${(pageText ?? '').slice(0, 6000)}`);
    return [...new Set([...fromTags, ...fromText])].slice(0, MAX_SKILLS_PER_JOB);
  }

  evidenceSkills(e: Evidence): string[] {
    const v = this.vocabulary();
    return [...new Set([...e.stack.map((s) => v.canonical(s)), ...v.extract(`${e.title}\n${e.problem ?? ''}\n${e.solution ?? ''}\n${e.result ?? ''}`)])];
  }

  // ---------- construção ----------
  rebuild(): { nodes: number; edges: number } {
    this.vocab = null;
    const since = new Date(Date.now() - WINDOW_DAYS * 86400000).toISOString();
    const items = (this.sql.prepare(`
      SELECT i.*, ii.page_text FROM items i LEFT JOIN item_intel ii ON ii.item_id = i.id
      WHERE i.kind = 'freela' AND (i.first_seen_at >= ? OR i.status != 'novo')`).all(since) as any[]);
    const nodes = new Map<string, GNode>();
    const edges = new Map<string, GEdge>();
    const node = (n: GNode) => nodes.set(n.id, { ...nodes.get(n.id), ...n, data: { ...nodes.get(n.id)?.data, ...n.data } });
    const edge = (src: string, dst: string, rel: Rel, w = 1) => {
      const k = `${src}|${dst}|${rel}`;
      const cur = edges.get(k);
      edges.set(k, { src, dst, rel, weight: (cur?.weight ?? 0) + w });
    };
    const skill = (s: string) => {
      if (!nodes.has(sk(s))) node({ id: sk(s), type: 'skill', label: s, data: {} });
    };

    const df = new Map<string, number>();
    for (const r of items) {
      const tags: string[] = JSON.parse(r.tags || '[]');
      const skills = this.jobSkills({ title: r.title, description: r.description, tags }, r.page_text);
      const score = r.llm_score ?? r.score;
      node({ id: jb(r.id), type: 'job', label: r.title, data: { score, bids: r.bids, status: r.status, source: r.source_name, seen: r.first_seen_at } });
      node({ id: `plat:${r.source_name}`, type: 'platform', label: r.source_name, data: {} });
      edge(jb(r.id), `plat:${r.source_name}`, 'POSTED_ON');
      if (r.company) {
        node({ id: `cli:${r.company.toLowerCase()}`, type: 'client', label: r.company, data: {} });
        edge(jb(r.id), `cli:${r.company.toLowerCase()}`, 'POSTED_BY');
      }
      for (const s of skills) {
        skill(s);
        edge(jb(r.id), sk(s), 'REQUIRES');
        df.set(s, (df.get(s) ?? 0) + 1);
      }
      const sorted = [...skills].sort();
      for (let a = 0; a < sorted.length; a++) for (let b = a + 1; b < sorted.length; b++) edge(sk(sorted[a]), sk(sorted[b]), 'CO_OCCURS');
    }

    const p = this.profiles.get();
    const v = this.vocabulary();
    node({ id: 'me', type: 'me', label: p.nome || 'Você', data: {} });
    for (const s of p.skills.fortes) { skill(v.canonical(s)); edge('me', sk(v.canonical(s)), 'HAS_SKILL', 2); }
    for (const s of p.skills.medias) {
      const c = v.canonical(s);
      skill(c);
      if (!edges.has(`me|${sk(c)}|HAS_SKILL`)) edge('me', sk(c), 'HAS_SKILL', 1);
    }
    for (const e of this.repo.listEvidence()) {
      node({ id: ev(e.id), type: 'evidence', label: e.title, data: { evidenceId: e.id } });
      for (const s of this.evidenceSkills(e)) { skill(s); edge(ev(e.id), sk(s), 'PROVES'); }
    }

    // IDF guardado no nó: skill rara pesa mais que "api" (que aparece em quase todo job)
    const n = Math.max(1, items.length);
    for (const nd of nodes.values()) {
      if (nd.type !== 'skill') continue;
      const d = df.get(nd.label) ?? 0;
      nd.data = { df: d, idf: Math.log(1 + n / (1 + d)) };
    }

    const insN = this.sql.prepare('INSERT INTO kg_nodes (id, type, label, data) VALUES (?, ?, ?, ?)');
    const insE = this.sql.prepare('INSERT INTO kg_edges (src, dst, rel, weight) VALUES (?, ?, ?, ?)');
    this.sql.exec('BEGIN');
    try {
      this.sql.exec('DELETE FROM kg_edges; DELETE FROM kg_nodes;');
      for (const nd of nodes.values()) insN.run(nd.id, nd.type, nd.label, JSON.stringify(nd.data));
      for (const e of edges.values()) insE.run(e.src, e.dst, e.rel, e.weight);
      this.sql.exec('COMMIT');
    } catch (e) {
      this.sql.exec('ROLLBACK');
      throw e;
    }
    this.dirty = false;
    this.builtAt = Date.now();
    this.builtFrom = this.fingerprint();
    this.log.log(`Grafo reconstruído: ${nodes.size} nós, ${edges.size} arestas`);
    return { nodes: nodes.size, edges: edges.size };
  }

  /** Atualização incremental de um job (ex.: recém-colado ou com página nova), sem reconstruir tudo. */
  upsertJob(item: Item, pageText?: string | null): string[] {
    this.ensure();
    const skills = this.jobSkills(item, pageText);
    const id = jb(item.id);
    this.sql.prepare('INSERT INTO kg_nodes (id, type, label, data) VALUES (?, \'job\', ?, ?) ON CONFLICT(id) DO UPDATE SET label = excluded.label, data = excluded.data')
      .run(id, item.title, JSON.stringify({ score: item.llmScore ?? item.score, bids: item.bids, status: item.status, source: item.sourceName }));
    this.sql.prepare(`DELETE FROM kg_edges WHERE src = ? AND rel = 'REQUIRES'`).run(id);
    const insSkill = this.sql.prepare(`INSERT OR IGNORE INTO kg_nodes (id, type, label, data) VALUES (?, 'skill', ?, '{"df":0,"idf":1}')`);
    const insEdge = this.sql.prepare(`INSERT OR REPLACE INTO kg_edges (src, dst, rel, weight) VALUES (?, ?, 'REQUIRES', 1)`);
    for (const s of skills) {
      insSkill.run(sk(s), s);
      insEdge.run(id, sk(s));
    }
    return skills;
  }

  // ---------- leitura ----------
  private idfMap(): Map<string, number> {
    const rows = this.sql.prepare(`SELECT label, json_extract(data, '$.idf') idf FROM kg_nodes WHERE type = 'skill'`).all() as any[];
    return new Map(rows.map((r) => [String(r.label), Number(r.idf ?? 1)]));
  }

  private skillsOfJob(itemId: string): string[] {
    return (this.sql.prepare(`SELECT n.label FROM kg_edges e JOIN kg_nodes n ON n.id = e.dst WHERE e.src = ? AND e.rel = 'REQUIRES'`).all(jb(itemId)) as any[])
      .map((r) => String(r.label));
  }

  /** Similaridade entre skills pela co-ocorrência (Jaccard: jobs com as duas ÷ jobs com qualquer uma). */
  private related(skills: string[]): Map<string, { score: number; from: string }> {
    const out = new Map<string, { score: number; from: string }>();
    if (!skills.length) return out;
    const ids = skills.map(sk);
    const ph = ids.map(() => '?').join(',');
    const rows = this.sql.prepare(`
      SELECT a.label a, b.label b, e.weight w, json_extract(a.data, '$.df') dfa, json_extract(b.data, '$.df') dfb
      FROM kg_edges e JOIN kg_nodes a ON a.id = e.src JOIN kg_nodes b ON b.id = e.dst
      WHERE e.rel = 'CO_OCCURS' AND (e.src IN (${ph}) OR e.dst IN (${ph}))`).all(...ids, ...ids) as any[];
    const set = new Set(skills);
    for (const r of rows) {
      const [from, to] = set.has(r.a) ? [r.a, r.b] : [r.b, r.a];
      if (set.has(to)) continue;
      const jac = r.w / Math.max(1, (r.dfa ?? 0) + (r.dfb ?? 0) - r.w);
      if (jac < 0.08 || r.w < 2) continue;
      if ((out.get(to)?.score ?? 0) < jac) out.set(to, { score: jac, from });
    }
    return out;
  }

  /**
   * GraphRAG: provas do Arsenal mais relevantes para um job.
   * Casamento direto (prova cobre uma skill pedida) vale idf; casamento por vizinhança
   * (prova cobre uma skill que costuma vir junto) vale idf × similaridade × 0,5.
   */
  relevantEvidence(itemId: string, k = 3, skills?: string[]): EvidenceHit[] {
    this.ensure();
    const jobSkills = skills ?? this.skillsOfJob(itemId);
    if (!jobSkills.length) return [];
    const idf = this.idfMap();
    const near = this.related(jobSkills);
    const direct = new Set(jobSkills);
    const proofs = this.sql.prepare(`
      SELECT n.label title, json_extract(n.data, '$.evidenceId') id, s.label skill
      FROM kg_edges e JOIN kg_nodes n ON n.id = e.src JOIN kg_nodes s ON s.id = e.dst
      WHERE e.rel = 'PROVES'`).all() as any[];
    const hits = new Map<number, EvidenceHit>();
    for (const r of proofs) {
      let gain = 0;
      let why = '';
      if (direct.has(r.skill)) {
        gain = idf.get(r.skill) ?? 1;
        why = r.skill;
      } else if (near.has(r.skill)) {
        const nb = near.get(r.skill)!;
        gain = (idf.get(r.skill) ?? 1) * nb.score * 0.5;
        why = `${r.skill} (vizinha de ${nb.from})`;
      }
      if (!gain) continue;
      const h: EvidenceHit = hits.get(r.id) ?? { id: Number(r.id), title: r.title, score: 0, via: [] };
      h.score += gain;
      h.via.push(why);
      hits.set(r.id, h);
    }
    return [...hits.values()].sort((a, b) => b.score - a.score).slice(0, k).map((h) => ({ ...h, score: Math.round(h.score * 100) / 100 }));
  }

  /** Jobs parecidos: 2 saltos no grafo (job → skill ← job), ponderado pelo idf das skills em comum. */
  similarJobs(itemId: string, k = 5): SimilarJob[] {
    this.ensure();
    const rows = this.sql.prepare(`
      SELECT substr(e2.src, 5) id, SUM(json_extract(s.data, '$.idf')) w, GROUP_CONCAT(s.label, '|') shared
      FROM kg_edges e1
      JOIN kg_edges e2 ON e2.dst = e1.dst AND e2.rel = 'REQUIRES' AND e2.src != e1.src
      JOIN kg_nodes s ON s.id = e1.dst
      WHERE e1.src = ? AND e1.rel = 'REQUIRES'
      GROUP BY e2.src
      ORDER BY w DESC LIMIT 40`).all(jb(itemId)) as any[];
    const mine = this.skillsOfJob(itemId).length || 1;
    const items = new Map(this.db.getMany(rows.map((r) => String(r.id))).map((i) => [i.id, i]));
    return rows
      .map((r) => ({ r, it: items.get(String(r.id)) }))
      .filter((x) => !!x.it && String(x.r.shared).split('|').length / mine >= 0.34)
      // batalhas que já tiveram desfecho ensinam mais: sobem na lista
      .sort((a, b) => b.r.w * (b.it!.status === 'novo' ? 1 : 1.5) - a.r.w * (a.it!.status === 'novo' ? 1 : 1.5))
      .slice(0, k)
      .map(({ r, it }) => ({ id: it!.id, title: it!.title, source: it!.sourceName, status: it!.status, score: it!.llmScore ?? it!.score ?? null, shared: String(r.shared).split('|') }));
  }

  /** Contexto do grafo para um job: o que o estrategista e o painel lateral recebem. */
  jobContext(item: Item, pageText?: string | null) {
    const skills = this.upsertJob(item, pageText);
    return { skills, evidence: this.relevantEvidence(item.id, 3, skills), similar: this.similarJobs(item.id, 5) };
  }

  /** Mapa do terreno (Sun Tzu): onde há demanda, pouca concorrência e você tem prova. */
  terrain(days = 60): TerrainRow[] {
    this.ensure();
    const since = new Date(Date.now() - days * 86400000).toISOString();
    const rows = this.sql.prepare(`
      SELECT s.label skill, COUNT(*) demanda,
        SUM(CASE WHEN COALESCE(i.llm_score, i.score) >= ${CLASS_A} THEN 1 ELSE 0 END) classeA,
        AVG(i.bids) mediaPropostas,
        SUM(CASE WHEN i.status IN ('candidatado','conversa','ganho','perdido') THEN 1 ELSE 0 END) enviadas,
        SUM(CASE WHEN i.status IN ('conversa','ganho') THEN 1 ELSE 0 END) respostas,
        SUM(CASE WHEN i.status = 'ganho' THEN 1 ELSE 0 END) ganhos,
        (SELECT COUNT(*) FROM kg_edges p WHERE p.dst = s.id AND p.rel = 'PROVES') provas,
        (SELECT weight FROM kg_edges h WHERE h.src = 'me' AND h.dst = s.id AND h.rel = 'HAS_SKILL') declarada
      FROM kg_nodes s
      JOIN kg_edges e ON e.dst = s.id AND e.rel = 'REQUIRES'
      JOIN items i ON 'job:' || i.id = e.src
      WHERE s.type = 'skill' AND i.first_seen_at >= ?
      GROUP BY s.id HAVING demanda >= 2`).all(since) as any[];
    const maxD = Math.max(1, ...rows.map((r) => r.demanda));
    return rows
      .map((r): TerrainRow => {
        const declarada = r.declarada >= 2 ? 'forte' : r.declarada ? 'media' : null;
        const fit = r.provas > 0 ? 1 : declarada === 'forte' ? 0.75 : declarada === 'media' ? 0.5 : 0.15;
        const avg = r.mediaPropostas === null ? null : Math.round(r.mediaPropostas);
        const competicao = avg === null ? 0.7 : 1 / (1 + avg / 20);
        const dn = r.demanda / maxD;
        const terreno: Terreno = r.provas > 0 ? 'favoravel' : declarada ? 'fortificar' : dn >= 0.25 ? 'reconhecer' : 'evitar';
        return {
          skill: r.skill, demanda: r.demanda, classeA: r.classeA, mediaPropostas: avg, provas: r.provas, declarada,
          enviadas: r.enviadas, respostas: r.respostas, ganhos: r.ganhos,
          oportunidade: Math.round(100 * Math.sqrt(dn) * fit * (0.4 + 0.6 * competicao)),
          terreno,
        };
      })
      .sort((a, b) => b.oportunidade - a.oportunidade || b.demanda - a.demanda);
  }

  /**
   * Nichos = comunidades do grafo de co-ocorrência de skills (propagação de rótulos ponderada).
   * Cada nó adota o rótulo mais forte entre os vizinhos até estabilizar; é determinístico.
   * O peso é o Jaccard (força da associação), não a contagem: assim skills genéricas que aparecem
   * em tudo ("api", "web") não viram hubs que engolem todos os nichos num só.
   */
  niches(minDemand = 2): Niche[] {
    this.ensure();
    const terrain = new Map(this.terrain(WINDOW_DAYS).map((t) => [t.skill, t]));
    const edges = (this.sql.prepare(`
      SELECT a.label a, b.label b, e.weight * 1.0 / (json_extract(a.data, '$.df') + json_extract(b.data, '$.df') - e.weight) w
      FROM kg_edges e JOIN kg_nodes a ON a.id = e.src JOIN kg_nodes b ON b.id = e.dst
      WHERE e.rel = 'CO_OCCURS' AND e.weight >= 2`).all() as any[]).filter((e) => e.w >= 0.12 && terrain.has(e.a) && terrain.has(e.b));
    const adj = new Map<string, Map<string, number>>();
    const link = (x: string, y: string, w: number) => {
      if (!adj.has(x)) adj.set(x, new Map());
      adj.get(x)!.set(y, w);
    };
    for (const e of edges) { link(e.a, e.b, e.w); link(e.b, e.a, e.w); }
    const nodes = [...adj.keys()].filter((s) => (terrain.get(s)?.demanda ?? 0) >= minDemand).sort();
    const label = new Map(nodes.map((n) => [n, n]));
    for (let it = 0; it < 25; it++) {
      let changed = false;
      for (const n of nodes) {
        const votes = new Map<string, number>();
        for (const [m, w] of adj.get(n)!) if (label.has(m)) votes.set(label.get(m)!, (votes.get(label.get(m)!) ?? 0) + w);
        if (!votes.size) continue;
        const best = [...votes.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
        if (best !== label.get(n)) { label.set(n, best); changed = true; }
      }
      if (!changed) break;
    }
    const groups = new Map<string, string[]>();
    for (const [n, l] of label) groups.set(l, [...(groups.get(l) ?? []), n]);
    const jobSkills = this.sql.prepare(`SELECT e.src job, n.label skill FROM kg_edges e JOIN kg_nodes n ON n.id = e.dst WHERE e.rel = 'REQUIRES'`).all() as any[];
    const bySkill = new Map<string, Set<string>>();
    for (const r of jobSkills) {
      if (!bySkill.has(r.skill)) bySkill.set(r.skill, new Set());
      bySkill.get(r.skill)!.add(r.job);
    }
    return [...groups.values()]
      .filter((g) => g.length >= 2)
      .map((g) => {
        const skills = g.sort((a, b) => (terrain.get(b)?.demanda ?? 0) - (terrain.get(a)?.demanda ?? 0));
        const jobs = new Set(skills.flatMap((s) => [...(bySkill.get(s) ?? [])]));
        const bids = skills.map((s) => terrain.get(s)?.mediaPropostas).filter((x): x is number => x !== null && x !== undefined);
        const fit = skills.filter((s) => { const t = terrain.get(s)!; return t.provas > 0 || !!t.declarada; }).length / skills.length;
        return {
          nome: skills.slice(0, 2).join(' + '), skills, demanda: jobs.size,
          mediaPropostas: bids.length ? Math.round(bids.reduce((a, b) => a + b, 0) / bids.length) : null,
          aderencia: Math.round(fit * 100),
        };
      })
      .sort((a, b) => b.demanda * (0.3 + b.aderencia / 100) - a.demanda * (0.3 + a.aderencia / 100));
  }

  /** Recorte do grafo para desenhar: você, suas provas e as skills mais pedidas. */
  overview(limit = 28): { nodes: GNode[]; edges: GEdge[] } {
    this.ensure();
    const terrain = this.terrain(WINDOW_DAYS).sort((a, b) => b.demanda - a.demanda).slice(0, limit);
    const keep = new Set(terrain.map((t) => sk(t.skill)));
    const all = (this.sql.prepare(`SELECT src, dst, rel, weight FROM kg_edges WHERE rel IN ('CO_OCCURS','HAS_SKILL','PROVES')`).all() as any[]) as GEdge[];
    const coo = all.filter((e) => e.rel === 'CO_OCCURS' && keep.has(e.src) && keep.has(e.dst) && e.weight >= 2)
      .sort((a, b) => b.weight - a.weight).slice(0, limit * 2);
    const mine = all.filter((e) => (e.rel === 'HAS_SKILL' || e.rel === 'PROVES') && keep.has(e.dst));
    const ids = new Set([...keep, ...mine.map((e) => e.src)]);
    const nodes = (this.sql.prepare(`SELECT * FROM kg_nodes WHERE id IN (${[...ids].map(() => '?').join(',')})`).all(...ids) as any[])
      .map((r) => {
        const t = terrain.find((x) => sk(x.skill) === r.id);
        return { id: r.id, type: r.type, label: r.label, data: { ...JSON.parse(r.data), ...(t ? { demanda: t.demanda, terreno: t.terreno } : {}) } };
      });
    return { nodes, edges: [...coo, ...mine] };
  }

  stats() {
    const c = (sql: string) => Number((this.sql.prepare(sql).get() as any).c);
    return {
      nodes: c('SELECT COUNT(*) c FROM kg_nodes'),
      edges: c('SELECT COUNT(*) c FROM kg_edges'),
      jobs: c(`SELECT COUNT(*) c FROM kg_nodes WHERE type = 'job'`),
      skills: c(`SELECT COUNT(*) c FROM kg_nodes WHERE type = 'skill'`),
      builtAt: this.builtAt ? new Date(this.builtAt).toISOString() : null,
    };
  }
}
