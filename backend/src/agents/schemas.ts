import { z } from 'zod';

export const Strategy = z.object({
  resumo: z.string().describe('1 a 2 frases: o que o cliente realmente quer entregue'),
  dorDoCliente: z.string().describe('A dor/risco de negócio por trás do pedido (o que tira o sono do cliente)'),
  requisitosOcultos: z.array(z.string()).describe('Requisitos implícitos que o cliente não escreveu mas vai cobrar'),
  riscos: z.array(z.string()).describe('Sinais de alerta: escopo vago, orçamento irreal, cliente sem histórico, pedido de trabalho grátis etc.'),
  sinaisDoCliente: z.string().describe('O que a página diz do cliente (avaliação, gasto, pagamento verificado, país, contratações). Vazio se não houver'),
  propostasConcorrentes: z.number().int().nullable().describe('Nº de propostas já enviadas, se a página informar; senão null'),
  adequacao: z.number().int().describe('0-100: quanto o perfil + arsenal entrega isso com excelência'),
  chanceVitoria: z.number().int().describe('0-100: chance realista de ser contratado (concorrência, idade do anúncio, cliente, preço, prova disponível, conta nova sem avaliações)'),
  decisao: z.enum(['atacar', 'ignorar']),
  motivo: z.string().describe('Uma frase justificando a decisão'),
  angulo: z.string().describe('O ângulo vencedor: o diferencial do perfil que mais pesa PARA ESTE cliente'),
  evidenciasRelevantes: z.array(z.number().int()).describe('ids do arsenal que provam competência para este job (só ids existentes)'),
  perguntasInteligentes: z.array(z.string()).describe('1 a 3 perguntas que mostram domínio e ajudam a fechar o escopo'),
  precoSugerido: z.string().describe('Valor sugerido NA MOEDA DO ORÇAMENTO DO JOB, dentro da faixa do cliente, com racional curto (a conta é nova). Escreva o número sem separador de milhar: "INR 25000", não "INR 25,000" nem "25.000"'),
  prazoSugerido: z.string().describe('Prazo realista de entrega'),
});
export type Strategy = z.infer<typeof Strategy>;

export const Drafts = z.object({
  variantes: z
    .array(
      z.object({
        nome: z.string().describe('"A" ou "B"'),
        abordagem: z.string().describe('Em poucas palavras, a abordagem desta variante (ex.: "diagnóstico + plano", "prova + resultado")'),
        texto: z.string().describe('Texto completo da proposta, pronto para colar'),
        preco: z.string().describe('Valor com moeda, sem separador de milhar (ex.: "INR 25000", "USD 18/h")'),
        prazo: z.string(),
        valorLance: z.number().nullable().describe('Só o número do lance para o campo da plataforma, na moeda do orçamento do job e dentro da faixa do cliente (ex.: 25000). null se não houver valor'),
        prazoDias: z.number().int().nullable().describe('Prazo de entrega em dias corridos (ex.: 10). null se não souber'),
      }),
    )
    .describe('Exatamente 2 variantes com abordagens diferentes'),
});
export type Drafts = z.infer<typeof Drafts>;

export const Critique = z.object({
  variante: z.string().describe('Nome da variante avaliada ("A" ou "B")'),
  nota: z.number().int().describe('0-100 pela rubrica'),
  problemas: z.array(z.string()),
  pontosFortes: z.array(z.string()),
  inventouExperiencia: z.boolean().describe('true se o texto afirma experiência, cliente, número ou resultado que NÃO está no arsenal/perfil'),
  afirmacoes: z
    .array(
      z.object({
        trecho: z.string().describe('Frase da proposta que afirma experiência passada, projeto feito, cliente, número ou resultado'),
        fonte: z.string().describe('Trecho COPIADO LITERALMENTE do perfil/arsenal que prova a afirmação; "" se não houver'),
      }),
    )
    .describe('TODAS as afirmações de experiência da variante ORIGINAL, cada uma com a citação que a prova'),
  versaoRevisada: z.string().describe('A proposta reescrita corrigindo todos os problemas (mesmo idioma, dentro do limite de caracteres)'),
});
export type Critique = z.infer<typeof Critique>;

/** O crítico avalia todas as variantes numa única chamada (economiza a cota gratuita). */
export const CritiqueBatch = z.object({ avaliacoes: z.array(Critique) });
export type CritiqueBatch = z.infer<typeof CritiqueBatch>;

export const Followup = z.object({
  mensagem: z.string().describe('Mensagem curta de follow-up, pronta para colar'),
});

export const ProfileAudit = z.object({
  titulo: z.string().describe('Título/headline do perfil na plataforma'),
  bio: z.string().describe('Texto "sobre mim" completo, no idioma da plataforma'),
  skills: z.array(z.string()).describe('Skills para cadastrar, em ordem de prioridade'),
  servicos: z.array(z.string()).describe('Pacotes/serviços produtizados para oferecer (com escopo e faixa de preço)'),
  dicas: z.array(z.string()).describe('Ações concretas para o perfil ganhar tração (foto, testes, portfólio, primeiras avaliações)'),
});
export type ProfileAudit = z.infer<typeof ProfileAudit>;

export const EvidenceDraft = z.object({
  titulo: z.string(),
  tipo: z.enum(['projeto', 'experiencia', 'aula', 'pesquisa', 'repo']),
  problema: z.string().describe('Problema do cliente/contexto. Vazio se as anotações não disserem'),
  solucao: z.string().describe('O que foi construído e como'),
  resultado: z.string().describe('Resultado/impacto SOMENTE se estiver nas anotações; senão vazio'),
  stack: z.array(z.string()),
  resumoEn: z.string().describe('2-3 frases em inglês para propostas no Upwork'),
  perguntas: z.array(z.string()).describe('Perguntas para o autor completar lacunas (números, prazos, escala, links de prova)'),
});
export type EvidenceDraft = z.infer<typeof EvidenceDraft>;

export const Retro = z.object({
  diagnostico: z.string(),
  oQueFunciona: z.array(z.string()),
  oQueNaoFunciona: z.array(z.string()),
  ajustes: z.array(z.string()).describe('Mudanças concretas para a próxima semana (nichos, preço, abordagem, plataformas, ritmo)'),
  metaProximaSemana: z.string(),
});
export type Retro = z.infer<typeof Retro>;
