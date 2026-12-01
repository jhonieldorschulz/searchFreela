import { Injectable, Logger } from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import { env } from '../common/config';

/** triage = barato e rápido (nota de muitos itens); writer = melhor modelo (estratégia, redação, crítica). */
export type LlmTask = 'triage' | 'writer';

export class LlmUnavailableError extends Error {
  constructor(msg = 'Defina ANTHROPIC_API_KEY no backend/.env para usar os agentes de IA.') {
    super(msg);
  }
}

export interface StructuredCall<S extends z.ZodTypeAny> {
  task: LlmTask;
  /** Instruções do agente. */
  system: string;
  /** Contexto estável (perfil + arsenal). Vai com cache_control para reaproveitar entre chamadas. */
  context?: string;
  user: string;
  schema: S;
  maxTokens?: number;
  effort?: 'low' | 'medium' | 'high';
}

/** Cliente único para todos os agentes: escolha de modelo, cache de prompt, saída validada por Zod e erros legíveis. */
@Injectable()
export class LlmService {
  private readonly log = new Logger(LlmService.name);
  private client: Anthropic | null = null;

  get enabled(): boolean {
    return !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
  }

  model(task: LlmTask): string {
    const legacy = env('LLM_MODEL');
    if (task === 'triage') return env('LLM_MODEL_TRIAGE', legacy || 'claude-haiku-5-5');
    return env('LLM_MODEL_WRITER', legacy || 'claude-opus-5-5');
  }

  private getClient(): Anthropic {
    this.client ??= new Anthropic({ maxRetries: 3 });
    return this.client;
  }

  /** Faz a chamada e devolve o objeto validado. Lança erro com mensagem em português quando falha. */
  async structured<S extends z.ZodTypeAny>(c: StructuredCall<S>): Promise<z.infer<S>> {
    if (!this.enabled) throw new LlmUnavailableError();
    const system: any[] = [];
    if (c.context) system.push({ type: 'text', text: c.context, cache_control: { type: 'ephemeral' } });
    system.push({ type: 'text', text: c.system });
    try {
      const res = await this.getClient().beta.messages.parse({
        model: this.model(c.task),
        max_tokens: c.maxTokens ?? 8000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: c.effort ?? (c.task === 'triage' ? 'low' : 'medium'), format: betaZodOutputFormat(c.schema) },
        system,
        messages: [{ role: 'user', content: c.user }],
      } as any);
      if (res.stop_reason === 'refusal') throw new Error('O modelo recusou esta solicitação.');
      const out = (res as any).parsed_output;
      if (!out) throw new Error(`Resposta sem conteúdo estruturado (stop_reason: ${res.stop_reason}).`);
      return out as z.infer<S>;
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError) throw new LlmUnavailableError('Chave da Anthropic inválida.');
      if (e instanceof Anthropic.RateLimitError) throw new Error('Limite de requisições da Anthropic atingido; tente em instantes.');
      if (e instanceof Anthropic.APIError) {
        this.log.warn(`Erro da API (${e.status}): ${e.message}`);
        throw new Error(`Erro da API da Anthropic (${e.status}).`);
      }
      throw e;
    }
  }
}
