export type ItemKind = 'freela' | 'vaga' | 'edital';
export type ItemStatus = 'novo' | 'interessa' | 'candidatado' | 'conversa' | 'ganho' | 'perdido' | 'descartado';
export type Classe = 'A' | 'B' | 'C';

export interface ApiResponse<T> {
  data: T | null;
  error: string | null;
  meta?: { total?: number; page?: number; pageSize?: number };
}

export interface Item {
  id: string;
  source: string;
  sourceName: string;
  kind: ItemKind;
  title: string;
  url: string;
  description?: string;
  company?: string;
  budget?: string;
  location?: string;
  contract?: string;
  tags: string[];
  publishedAt?: string;
  deadline?: string;
  firstSeenAt: string;
  lastSeenAt: string;
  status: ItemStatus;
  notes?: string;
  score: number;
  scoreReasons: string[];
  llmScore?: number;
  llmSummary?: string;
  alertedAt?: string;
  bids?: number;
  classe: Classe;
  hasDraft?: boolean;
}

export interface KindStats {
  kind: ItemKind;
  total: number;
  novos24h: number;
  interessa: number;
  candidatado: number;
  compativeis: number;
  classeANovos: number;
}

export interface CollectSummary {
  startedAt: string;
  finishedAt: string;
  sources: { id: string; ok: boolean; found: number; newCount: number; error?: string }[];
  newTotal: number;
  llmEvaluated: number;
  attacked?: number;
  alerted: number;
}

export interface Funnel {
  days: number;
  sentToday: number;
  sent: number;
  viewed: number;
  replied: number;
  interviews: number;
  won: number;
  drafts: number;
  bySource: { source: string; sent: number; replied: number; won: number }[];
  byVariant: { variant: string; sent: number; replied: number }[];
}

export interface FollowupDue {
  itemId: string;
  title: string;
  url: string;
  sourceName: string;
  sentAt: string;
  daysSinceSent: number;
  followups: number;
}

export interface Retro {
  diagnostico: string;
  oQueFunciona: string[];
  oQueNaoFunciona: string[];
  ajustes: string[];
  metaProximaSemana: string;
  at: string;
}

export interface Stats {
  byKind: KindStats[];
  running: boolean;
  lastRun: CollectSummary | null;
  llmEnabled: boolean;
  funnel: Funnel;
  dailyGoal: number;
  followupsDue: number;
  llm?: LlmStatus;
}

export interface LlmStatus {
  provider: string | null;
  configured: boolean;
  models: { writer: string[]; triage: string[] };
  usedToday: number;
  dailyLimit: number;
  remaining: number | null;
  triageEnabled: boolean;
}

export interface SourceInfo {
  id: string;
  name: string;
  kind: ItemKind;
  homepage: string;
  method: string;
  enabled: boolean;
  disabledReason?: string;
  lastRun: {
    startedAt?: string;
    finishedAt?: string;
    ok?: boolean;
    found?: number;
    newCount?: number;
    error?: string;
    totalItems?: number;
  } | null;
  /** Coleta assistida (site barra robôs): páginas para abrir e mandar pelo favorito. */
  assisted?: { urls: string[]; blockedSince: string | null; lastImport: string | null } | null;
}

export interface ImportResult {
  source: string;
  name: string;
  found: number;
  newCount: number;
  top: { id: string; title: string; score: number; classe: Classe }[];
}

export interface ItemFilters {
  kind?: ItemKind | '';
  source?: string;
  status?: ItemStatus | 'ativos' | '' | string;
  q?: string;
  minScore?: number;
  sort?: 'score' | 'recent' | 'deadline';
  page?: number;
  pageSize?: number;
}

// ---------- agentes ----------
export type AttackStage = 'fila' | 'batedor' | 'estrategista' | 'redator' | 'critico' | 'pronto' | 'ignorado' | 'erro' | 'cancelado';
export interface AttackState {
  stage: AttackStage;
  startedAt: string;
  finishedAt?: string;
  error?: string;
  jobId?: number;
  position?: number;
}

// ---------- esteira de ataques ----------
export type AttackJobStatus = 'fila' | 'rodando' | 'pronto' | 'ignorado' | 'erro' | 'cancelado';
export interface AttackJob {
  id: number;
  itemId: string;
  status: AttackJobStatus;
  stage?: string;
  force: boolean;
  priority: number;
  origin: 'painel' | 'auto' | 'copiloto';
  attempts: number;
  error?: string;
  stages: { stage: string; at: string }[];
  enqueuedAt: string;
  startedAt?: string;
  finishedAt?: string;
  title: string;
  url: string;
  sourceName: string;
  classe: Classe;
  score: number;
  itemStatus: ItemStatus;
  position?: number;
  bestDraft?: { id: number; variant: string; critiqueScore?: number };
}

export interface AttackBoard {
  worker: boolean;
  concurrency: number;
  timeoutMin: number;
  running: number;
  queued: number;
  paused: 'cota' | 'ia-desligada' | null;
  llm: { remaining: number | null; dailyLimit: number; usedToday: number; attacksLeft: number | null };
  avgSeconds: number | null;
  etaSeconds: number | null;
  jobs: AttackJob[];
}

export interface EnqueueResult {
  queued: { id: number; itemId: string }[];
  skipped: { itemId: string; motivo: string }[];
  cotaParaMais: number | null;
}

export interface ReadyProposal {
  item: Item;
  proposals: Proposal[];
  analysis: Pick<Strategy, 'decisao' | 'chanceVitoria' | 'adequacao' | 'precoSugerido' | 'prazoSugerido' | 'angulo' | 'motivo'> | null;
}

export interface Strategy {
  resumo: string;
  dorDoCliente: string;
  requisitosOcultos: string[];
  riscos: string[];
  sinaisDoCliente: string;
  propostasConcorrentes: number | null;
  adequacao: number;
  chanceVitoria: number;
  decisao: 'atacar' | 'ignorar';
  motivo: string;
  angulo: string;
  evidenciasRelevantes: number[];
  perguntasInteligentes: string[];
  precoSugerido: string;
  prazoSugerido: string;
}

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
  /** Lance para os campos da plataforma: número puro na moeda do projeto e prazo em dias. */
  bid?: { amount: number; currency: string; hourly: boolean; days: number | null; adjusted?: string };
  status: 'rascunho' | 'enviada' | 'descartada';
  createdAt: string;
  sentAt?: string;
}

export type EventType = 'enviada' | 'visualizada' | 'respondida' | 'entrevista' | 'ganho' | 'perdido' | 'followup' | 'nota';
export interface ItemEvent {
  id: number;
  itemId: string;
  type: EventType;
  note?: string;
  at: string;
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
  updatedAt?: string;
}

export interface EvidenceDraft {
  titulo: string;
  tipo: Evidence['type'];
  problema: string;
  solucao: string;
  resultado: string;
  stack: string[];
  resumoEn: string;
  perguntas: string[];
}

export interface Dossier {
  item: Item;
  analysis: Strategy | null;
  analyzedAt: string | null;
  bids: number | null;
  enrichedAt: string | null;
  proposals: Proposal[];
  events: ItemEvent[];
  attack: AttackState | null;
  evidence: Evidence[];
}

export interface Profile {
  nome: string;
  empresa?: string;
  resumo: string;
  posicionamento?: string;
  skills: { fortes: string[]; medias: string[]; dominio: string[] };
  palavrasNegativas: string[];
  preferencias: { contrato: string[]; remoto: boolean; valorMinimoHoraBRL?: number };
  links?: { label: string; url: string }[];
  metaDiaria?: number;
}

export interface ProfileAudit {
  titulo: string;
  bio: string;
  skills: string[];
  servicos: string[];
  dicas: string[];
  at?: string;
}

export interface Gap {
  tag: string;
  count: number;
  status: 'provado' | 'sem-prova' | 'fora';
}

// ---------- grafo de conhecimento ----------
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

export interface Niche {
  nome: string;
  skills: string[];
  demanda: number;
  mediaPropostas: number | null;
  aderencia: number;
}

export interface GraphNode {
  id: string;
  type: 'me' | 'job' | 'skill' | 'evidence' | 'platform' | 'client';
  label: string;
  data: { demanda?: number; terreno?: Terreno; [k: string]: unknown };
}

export interface GraphEdge {
  src: string;
  dst: string;
  rel: 'REQUIRES' | 'POSTED_ON' | 'POSTED_BY' | 'PROVES' | 'HAS_SKILL' | 'CO_OCCURS';
  weight: number;
}

export interface GraphStats {
  nodes: number;
  edges: number;
  jobs: number;
  skills: number;
  builtAt: string | null;
}

export interface JobGraph {
  skills: string[];
  evidence: { id: number; title: string; score: number; via: string[] }[];
  similar: { id: string; title: string; source: string; status: ItemStatus; score: number | null; shared: string[] }[];
}

// ---------- copiloto ----------
export interface CopilotStep {
  tool: string;
  args: Record<string, unknown>;
  result?: string;
}

export interface CopilotReply {
  threadId: string;
  reply: string;
  steps: CopilotStep[];
}
