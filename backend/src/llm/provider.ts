import { z } from 'zod';

/** triage = muitos itens, barato; writer = estratégia, redação e crítica (precisa de qualidade). */
export type LlmTask = 'triage' | 'writer';

export interface StructuredRequest<S extends z.ZodTypeAny> {
  task: LlmTask;
  /** Instruções do agente (papel, doutrina, regras). */
  system: string;
  /** Contexto estável (perfil + arsenal); provedores com cache o reaproveitam. */
  context?: string;
  user: string;
  schema: S;
  maxTokens?: number;
  effort?: 'low' | 'medium' | 'high';
}

export interface StructuredResult<T> {
  value: T;
  /** Modelo que efetivamente respondeu (útil quando há fallback entre modelos). */
  model: string;
  /** Requisições HTTP gastas (inclui reparos). */
  requests: number;
}

/** Motor de linguagem plugável. Os agentes não sabem qual provedor está por trás. */
export interface LlmProvider {
  readonly name: string;
  readonly configured: boolean;
  models(task: LlmTask): string[];
  structured<S extends z.ZodTypeAny>(req: StructuredRequest<S>): Promise<StructuredResult<z.infer<S>>>;
}

export class LlmUnavailableError extends Error {
  constructor(msg = 'Nenhum motor de IA configurado. Defina OPENROUTER_API_KEY (gratuito) no backend/.env.') {
    super(msg);
  }
}

export class LlmBudgetError extends Error {
  constructor(msg: string) {
    super(msg);
  }
}
