import { Injectable, Logger } from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import { env } from '../common/config';
import { Item } from '../common/types';
import { Profile } from './profile';

const Evaluation = z.object({
  nota: z.number().int().describe('0 a 100: quanto a oportunidade combina com o perfil/projetos'),
  resumo: z.string().describe('2 a 3 frases em português: o que é, por que combina ou não, e próximos passos'),
  prazo: z.string().describe('Prazo/data limite se aparecer no texto, ou string vazia'),
  valor: z.string().describe('Valor/orçamento/teto de recursos se aparecer, ou string vazia'),
});
export type Evaluation = z.infer<typeof Evaluation>;

/**
 * Passo 4: avaliação de compatibilidade com Claude.
 * Só roda quando ANTHROPIC_API_KEY está definida (ou outra credencial que o SDK reconheça).
 */
@Injectable()
export class LlmScorerService {
  private readonly log = new Logger(LlmScorerService.name);
  private client: Anthropic | null = null;

  get enabled(): boolean {
    return !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
  }

  private getClient(): Anthropic {
    this.client ??= new Anthropic();
    return this.client;
  }

  async evaluate(item: Item, profile: Profile): Promise<Evaluation | null> {
    if (!this.enabled) return null;
    const model = env('LLM_MODEL', 'claude-opus-5-5');
    const system =
      'Você avalia oportunidades (freelas, vagas remotas e editais de fomento) para um profissional/empresa brasileira. ' +
      'Seja direto e realista: penalize requisitos que o perfil não atende, vagas presenciais, regime CLT quando o foco é PJ, ' +
      'e editais restritos a ICTs/universidades quando o proponente é empresa. Responda sempre em português.';
    const perfil = JSON.stringify(
      { resumo: profile.resumo, skills: profile.skills, preferencias: profile.preferencias, projetos: profile.projetos },
      null,
      1,
    );
    const oportunidade = JSON.stringify(
      {
        tipo: item.kind, fonte: item.sourceName, titulo: item.title, empresa_orgao: item.company,
        descricao: item.description, tags: item.tags, contrato: item.contract, local: item.location,
        orcamento: item.budget, prazo: item.deadline, link: item.url,
      },
      null,
      1,
    );
    try {
      const res = await this.getClient().beta.messages.parse({
        model,
        max_tokens: 4000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'low', format: betaZodOutputFormat(Evaluation) },
        system,
        messages: [
          {
            role: 'user',
            content: `<perfil>\n${perfil}\n</perfil>\n\n<oportunidade>\n${oportunidade}\n</oportunidade>\n\nAvalie a compatibilidade.`,
          },
        ],
      } as any);
      if (res.stop_reason === 'refusal') return null;
      const out = (res as any).parsed_output as Evaluation | null;
      if (!out) return null;
      return { ...out, nota: Math.max(0, Math.min(100, Math.round(out.nota))) };
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError) this.log.error('Chave da Anthropic inválida; avaliação por LLM desativada.');
      else if (e instanceof Anthropic.RateLimitError) this.log.warn('Limite de requisições atingido; tentando na próxima coleta.');
      else if (e instanceof Anthropic.APIError) this.log.warn(`Erro da API (${e.status}): ${e.message}`);
      else this.log.warn(`Falha ao avaliar "${item.title}": ${(e as Error).message}`);
      return null;
    }
  }
}
