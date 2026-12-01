import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { LlmService } from '../llm/llm.service';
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
 * Triagem rápida de compatibilidade (modelo barato) para muitos itens por coleta.
 * A análise profunda de ataque fica com o Estrategista (agents/).
 */
@Injectable()
export class LlmScorerService {
  private readonly log = new Logger(LlmScorerService.name);

  constructor(private readonly llm: LlmService) {}

  get enabled(): boolean {
    return this.llm.enabled;
  }

  /** Triagem por IA só quando sobra cota além da reserva para propostas. */
  canRun(): boolean {
    return this.llm.canTriage();
  }

  async evaluate(item: Item, profile: Profile): Promise<Evaluation | null> {
    if (!this.enabled) return null;
    const perfil = JSON.stringify(
      { resumo: profile.resumo, skills: profile.skills, preferencias: profile.preferencias, projetos: profile.projetos },
      null,
      1,
    );
    const oportunidade = JSON.stringify(
      {
        tipo: item.kind, fonte: item.sourceName, titulo: item.title, empresa_orgao: item.company,
        descricao: item.description, tags: item.tags, contrato: item.contract, local: item.location,
        orcamento: item.budget, prazo: item.deadline, propostas_concorrentes: item.bids, link: item.url,
      },
      null,
      1,
    );
    try {
      const out = await this.llm.structured({
        task: 'triage',
        context: `<perfil>\n${perfil}\n</perfil>`,
        system:
          'Você avalia oportunidades (freelas, vagas remotas e editais de fomento) para um profissional/empresa brasileira. ' +
          'Seja direto e realista: penalize requisitos que o perfil não atende, vagas presenciais, regime CLT quando o foco é PJ, ' +
          'e editais restritos a ICTs/universidades quando o proponente é empresa. Responda sempre em português.',
        user: `<oportunidade>\n${oportunidade}\n</oportunidade>\n\nAvalie a compatibilidade.`,
        schema: Evaluation,
        maxTokens: 4000,
      });
      return { ...out, nota: Math.max(0, Math.min(100, Math.round(out.nota))) };
    } catch (e) {
      this.log.warn(`Falha ao avaliar "${item.title}": ${(e as Error).message}`);
      return null;
    }
  }
}
