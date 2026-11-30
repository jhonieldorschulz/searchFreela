export type ItemKind = 'freela' | 'vaga' | 'edital';
export type ItemStatus = 'novo' | 'interessa' | 'candidatado' | 'descartado';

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
}

export interface ApiResponse<T> {
  data: T | null;
  error: string | null;
  meta?: Record<string, unknown>;
}

export const ok = <T>(data: T, meta?: Record<string, unknown>): ApiResponse<T> => ({ data, error: null, meta });
