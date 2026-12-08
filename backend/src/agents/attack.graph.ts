import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import type { Bid } from './budget';
import type { Critique, Strategy } from './schemas';

/**
 * Grafo de ataque a um job (LangGraph):
 *
 *   START → batedor (+ grafo de conhecimento) → estrategista ─┬─(ignorar e não forçado)→ END
 *                                   └→ redator → crítico ─┬─(abaixo da régua, ou afirmação sem prova no Arsenal)→ crítico
 *                                                         └→ salvar → END
 *
 * Cada nó é uma função pura sobre o estado; as dependências (LLM, banco, rede) entram por AttackDeps,
 * o que deixa o grafo testável sem rede e sem chave.
 */

export interface Draft {
  variant: string;
  approach: string;
  text: string;
  price: string;
  timeline: string;
  /** Lance conferido por código: moeda do projeto, dentro da faixa do cliente, prazo em dias. */
  bid?: Bid;
  critique?: Pick<Critique, 'nota' | 'problemas' | 'pontosFortes'>;
  /** Problemas detectados por código (contato, links), somados à crítica do modelo. */
  guardIssues?: string[];
  /** Afirmações de experiência cuja citação não existe no perfil/arsenal (conferido por código). */
  unsupported?: string[];
  /** Afirmações que o crítico provou com citação real (não são removidas depois). */
  verified?: string[];
}

export const AttackState = Annotation.Root({
  itemId: Annotation<string>(),
  force: Annotation<boolean>(),
  injectionFlags: Annotation<string[]>({ reducer: (_a, b) => b, default: () => [] }),
  /** Contexto vindo do grafo de conhecimento (provas por skill, jobs parecidos e seus desfechos). */
  graphHints: Annotation<string>({ reducer: (_a, b) => b, default: () => '' }),
  strategy: Annotation<Strategy | null>({ reducer: (_a, b) => b, default: () => null }),
  drafts: Annotation<Draft[]>({ reducer: (_a, b) => b, default: () => [] }),
  critiqueRounds: Annotation<number>({ reducer: (_a, b) => b, default: () => 0 }),
  outcome: Annotation<'pronto' | 'ignorado' | null>({ reducer: (_a, b) => b, default: () => null }),
});
export type AttackStateT = typeof AttackState.State;

export type AttackStage = 'batedor' | 'estrategista' | 'redator' | 'critico';

export interface AttackDeps {
  onStage(itemId: string, stage: AttackStage): void;
  scout(itemId: string): Promise<{ injectionFlags: string[]; graphHints?: string }>;
  strategize(itemId: string, injectionFlags: string[], graphHints?: string): Promise<Strategy>;
  write(itemId: string, strategy: Strategy): Promise<Draft[]>;
  critique(itemId: string, drafts: Draft[]): Promise<Draft[]>;
  save(itemId: string, drafts: Draft[]): Promise<void>;
  /** Régua de qualidade do crítico (0-100) e máximo de rodadas de revisão. */
  minScore: number;
  maxRounds: number;
}

export const needsRevision = (d: Draft, minScore: number) =>
  (d.critique?.nota ?? 0) < minScore || !!d.guardIssues?.length || !!d.unsupported?.length;

/**
 * Mais uma rodada? Até maxRounds pela régua de qualidade; afirmação sem prova ganha UMA rodada extra,
 * porque inventar experiência é o único erro que não se aceita mesmo com a cota apertada.
 */
export const anotherRound = (drafts: Draft[], rounds: number, deps: Pick<AttackDeps, 'minScore' | 'maxRounds'>) =>
  (rounds < deps.maxRounds && drafts.some((d) => needsRevision(d, deps.minScore))) ||
  (rounds < deps.maxRounds + 1 && drafts.some((d) => d.unsupported?.length));

export function buildAttackGraph(deps: AttackDeps) {
  return new StateGraph(AttackState)
    .addNode('batedor', async (s: AttackStateT) => {
      deps.onStage(s.itemId, 'batedor');
      return await deps.scout(s.itemId);
    })
    .addNode('estrategista', async (s: AttackStateT) => {
      deps.onStage(s.itemId, 'estrategista');
      return { strategy: await deps.strategize(s.itemId, s.injectionFlags, s.graphHints) };
    })
    .addNode('redator', async (s: AttackStateT) => {
      deps.onStage(s.itemId, 'redator');
      return { drafts: await deps.write(s.itemId, s.strategy!) };
    })
    .addNode('critico', async (s: AttackStateT) => {
      deps.onStage(s.itemId, 'critico');
      return { drafts: await deps.critique(s.itemId, s.drafts), critiqueRounds: s.critiqueRounds + 1 };
    })
    .addNode('salvar', async (s: AttackStateT) => {
      await deps.save(s.itemId, s.drafts);
      return { outcome: 'pronto' as const };
    })
    .addNode('ignorar', async () => ({ outcome: 'ignorado' as const }))
    .addEdge(START, 'batedor')
    .addEdge('batedor', 'estrategista')
    .addConditionalEdges('estrategista', (s: AttackStateT) => (s.strategy?.decisao === 'ignorar' && !s.force ? 'ignorar' : 'redator'), {
      ignorar: 'ignorar',
      redator: 'redator',
    })
    .addEdge('redator', 'critico')
    .addConditionalEdges(
      'critico',
      (s: AttackStateT) => (anotherRound(s.drafts, s.critiqueRounds, deps) ? 'critico' : 'salvar'),
      { critico: 'critico', salvar: 'salvar' },
    )
    .addEdge('salvar', END)
    .addEdge('ignorar', END)
    .compile();
}
