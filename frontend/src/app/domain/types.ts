export type ItemKind = 'freela' | 'vaga' | 'edital';
export type ItemStatus = 'novo' | 'interessa' | 'candidatado' | 'descartado';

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
}

export interface KindStats {
  kind: ItemKind;
  total: number;
  novos24h: number;
  interessa: number;
  candidatado: number;
  compativeis: number;
}

export interface CollectSummary {
  startedAt: string;
  finishedAt: string;
  sources: { id: string; ok: boolean; found: number; newCount: number; error?: string }[];
  newTotal: number;
  llmEvaluated: number;
  alerted: number;
}

export interface Stats {
  byKind: KindStats[];
  running: boolean;
  lastRun: CollectSummary | null;
  llmEnabled: boolean;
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
}

export interface ItemFilters {
  kind?: ItemKind | '';
  source?: string;
  status?: ItemStatus | 'ativos' | '';
  q?: string;
  minScore?: number;
  sort?: 'score' | 'recent' | 'deadline';
  page?: number;
  pageSize?: number;
}

export const KIND_LABEL: Record<ItemKind, string> = { freela: 'Freelas', vaga: 'Vagas PJ/remotas', edital: 'Editais' };
export const KIND_TITLE: Record<ItemKind, string> = { vaga: 'Vagas remotas', freela: 'Jobs freelance', edital: 'Editais' };
export const KIND_HINT: Record<ItemKind, string> = {
  vaga: 'Vagas remotas, com destaque para contrato PJ, em portais brasileiros e internacionais.',
  freela: 'Projetos avulsos em plataformas de freelance.',
  edital: 'Chamadas públicas e editais de fomento compatíveis com os projetos da Huppers.',
};
export const KIND_ROUTE: Record<ItemKind, string> = { vaga: '/vagas', freela: '/freelas', edital: '/editais' };

export const STATUS_LABEL: Record<ItemStatus, string> = {
  novo: 'Novo',
  interessa: 'Interessa',
  candidatado: 'Candidatado',
  descartado: 'Descartado',
};

export const effectiveScore = (i: Item) => i.llmScore ?? i.score;
