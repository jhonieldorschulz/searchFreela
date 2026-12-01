import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import { LlmProvider, LlmTask, LlmUnavailableError, StructuredRequest, StructuredResult } from './provider';

/** Claude direto pela API da Anthropic (opcional, pago). Usa cache de prompt no dossiê. */
export class AnthropicProvider implements LlmProvider {
  readonly name = 'Anthropic';
  private client: Anthropic | null = null;

  constructor(private readonly modelsByTask: Record<LlmTask, string[]>) {}

  get configured(): boolean {
    return !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
  }

  models(task: LlmTask): string[] {
    return this.modelsByTask[task];
  }

  async structured<S extends z.ZodTypeAny>(req: StructuredRequest<S>): Promise<StructuredResult<z.infer<S>>> {
    if (!this.configured) throw new LlmUnavailableError('Defina ANTHROPIC_API_KEY no backend/.env.');
    this.client ??= new Anthropic({ maxRetries: 3 });
    const model = this.models(req.task)[0];
    const system: any[] = [];
    if (req.context) system.push({ type: 'text', text: req.context, cache_control: { type: 'ephemeral' } });
    system.push({ type: 'text', text: req.system });
    try {
      const res = await this.client.beta.messages.parse({
        model,
        max_tokens: req.maxTokens ?? 8000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: req.effort ?? (req.task === 'triage' ? 'low' : 'medium'), format: betaZodOutputFormat(req.schema) },
        system,
        messages: [{ role: 'user', content: req.user }],
      } as any);
      if (res.stop_reason === 'refusal') throw new Error('O modelo recusou esta solicitação.');
      const out = (res as any).parsed_output;
      if (!out) throw new Error(`Resposta sem conteúdo estruturado (stop_reason: ${res.stop_reason}).`);
      return { value: out, model: res.model, requests: 1 };
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError) throw new LlmUnavailableError('Chave da Anthropic inválida.');
      if (e instanceof Anthropic.RateLimitError) throw new Error('Limite de requisições da Anthropic atingido.');
      if (e instanceof Anthropic.APIError) throw new Error(`Erro da API da Anthropic (${e.status}).`);
      throw e;
    }
  }
}
