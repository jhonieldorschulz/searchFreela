export type ItemKind = 'freela' | 'vaga' | 'edital';
/**
 * Etapas do funil: novo (triagem) → interessa (atacar/proposta) → candidatado (enviada)
 * → conversa → ganho | perdido. "descartado" sai do funil.
 */
export type ItemStatus = 'novo' | 'interessa' | 'candidatado' | 'conversa' | 'ganho' | 'perdido' | 'descartado';
export const ITEM_STATUSES: ItemStatus[] = ['novo', 'interessa', 'candidatado', 'conversa', 'ganho', 'perdido', 'descartado'];

/** Item normalizado que todo coletor devolve. */
export interface RawItem {
  externalId: string;
  title: string;
  url: string;
  description?: string;
  company?: string;
  budget?: string;
  location?: string;
  contract?: string;
  tags?: string[];
  publishedAt?: string; // ISO
  deadline?: string; // ISO
  /** Nº de propostas já enviadas por concorrentes, quando a fonte informa. */
  bids?: number;
}

export interface Item extends RawItem {
  id: string;
  source: string;
  sourceName: string;
  kind: ItemKind;
  tags: string[];
  firstSeenAt: string;
  lastSeenAt: string;
  status: ItemStatus;
  notes?: string;
  score: number;
  scoreReasons: string[];
  llmScore?: number;
  llmSummary?: string;
  alertedAt?: string;
  /** Classe de ataque derivada da nota efetiva (ver scoring/classes.ts). */
  classe: 'A' | 'B' | 'C';
  /** Item tem proposta em rascunho pronta para revisão. */
  hasDraft?: boolean;
}

export interface ApiResponse<T> {
  data: T | null;
  error: string | null;
  meta?: Record<string, unknown>;
}

export const ok = <T>(data: T, meta?: Record<string, unknown>): ApiResponse<T> => ({ data, error: null, meta });
