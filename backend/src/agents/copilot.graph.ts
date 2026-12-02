import { AIMessage, BaseMessage, SystemMessage, ToolMessage } from '@langchain/core/messages';
import type { StructuredToolInterface } from '@langchain/core/tools';
import { Annotation, BaseCheckpointSaver, END, MessagesAnnotation, START, StateGraph } from '@langchain/langgraph';
import { randomUUID } from 'node:crypto';
import { UNTRUSTED_RULE } from '../security/guards';

/**
 * Copiloto: agente ReAct escrito à mão em LangGraph (raciocina → chama ferramenta → observa → repete).
 *
 *   START → agente ─┬─(pediu ferramenta e passos < máx)→ ferramentas → agente
 *                   ├─(pediu ferramenta no limite)→ limite → END
 *                   └─(respondeu)→ END
 *
 * O histórico fica no checkpointer (MemorySaver) por thread_id: a conversa continua entre requisições.
 */

export const COPILOTO = `Você é o copiloto do searchFreela, o radar e a máquina de propostas de um freelancer brasileiro de software
(IA aplicada, integrações/APIs, automação, front-end). Doutrina: A Arte da Guerra — lute só batalhas ganháveis,
conheça o inimigo (concorrência, cliente), escolha o terreno (nichos com prova e pouca concorrência), velocidade.
Regras:
- Use as ferramentas para buscar dados reais antes de opinar; cite os ids e títulos dos jobs.
- Só chame atacar_job quando o usuário pedir explicitamente para atacar/gerar proposta de um job específico (gasta cota).
- Você nunca envia propostas nem fala com clientes: o envio é sempre humano.
- Números só dos dados das ferramentas. Se a concorrência (propostas) não vier nos dados, diga "desconhecida";
  nunca estime ("costuma ter 10-20 propostas") nem invente experiência do usuário além do que as ferramentas mostram.
- Status: "novo" = não visto; "interessa" = marcado ou com rascunho gerado (NÃO é resultado); "candidatado" = proposta enviada;
  "conversa"/"ganho"/"perdido" = resultados reais. Só tire conclusões sobre o que converte a partir de resultados reais.
- Responda em português, curto e acionável: no máximo ~12 linhas, texto simples com listas "-" e o próximo passo.
  Sem tabelas, sem títulos "#", sem negrito em excesso (o painel mostra texto puro).
${UNTRUSTED_RULE}`;

export interface ChatModelLike {
  bindTools(tools: StructuredToolInterface[]): { invoke(messages: BaseMessage[]): Promise<BaseMessage> };
}

export const CopilotState = Annotation.Root({
  ...MessagesAnnotation.spec,
  passos: Annotation<number>({ reducer: (_a, b) => b, default: () => 0 }),
});
type S = typeof CopilotState.State;

export interface CopilotDeps {
  model: ChatModelLike;
  tools: StructuredToolInterface[];
  checkpointer?: BaseCheckpointSaver;
  /** Chamado antes de cada ida ao modelo (controle de cota). */
  beforeModel?(): void;
  afterModel?(): void;
  maxSteps?: number;
}

export function buildCopilotGraph(d: CopilotDeps) {
  const bound = d.model.bindTools(d.tools);
  const max = d.maxSteps ?? 6;
  const byName = new Map(d.tools.map((t) => [t.name, t]));
  return new StateGraph(CopilotState)
    .addNode('agente', async (s: S) => {
      d.beforeModel?.();
      const reply = await bound.invoke([new SystemMessage(COPILOTO), ...s.messages]);
      d.afterModel?.();
      // o redutor de mensagens mescla por id: um provedor que repete ids apagaria a chamada de ferramenta anterior
      if (!reply.id || s.messages.some((m) => m.id === reply.id)) reply.id = randomUUID();
      return { messages: [reply], passos: s.passos + 1 };
    })
    .addNode('ferramentas', async (s: S) => {
      // nó de ferramentas: executa cada tool_call do modelo e devolve a observação como ToolMessage
      const last = s.messages[s.messages.length - 1] as AIMessage;
      const out = await Promise.all((last.tool_calls ?? []).map(async (c) => {
        const t = byName.get(c.name);
        let content: string;
        try {
          if (!t) throw new Error(`Ferramenta desconhecida: ${c.name}`);
          const r = await t.invoke(c.args);
          content = typeof r === 'string' ? r : JSON.stringify(r);
        } catch (e) {
          // o erro volta para o modelo, que pode corrigir os argumentos
          content = `Erro: ${(e as Error).message}`;
        }
        return new ToolMessage({ content, tool_call_id: c.id ?? c.name, name: c.name });
      }));
      return { messages: out };
    })
    // estourou o limite com ferramentas pendentes: fecha cada tool_call (a API exige) e encerra o turno
    .addNode('limite', async (s: S) => {
      const last = s.messages[s.messages.length - 1] as AIMessage;
      return {
        messages: [
          ...(last.tool_calls ?? []).map((c) => new ToolMessage({ content: 'Não executada: limite de passos.', tool_call_id: c.id ?? c.name, name: c.name })),
          new AIMessage('Parei no limite de passos deste turno. Diga como seguir ou faça uma pergunta mais específica.'),
        ],
      };
    })
    .addEdge(START, 'agente')
    .addConditionalEdges(
      'agente',
      (s: S) => {
        const last = s.messages[s.messages.length - 1] as AIMessage;
        if (!last?.tool_calls?.length) return END;
        return s.passos < max ? 'ferramentas' : 'limite';
      },
      { ferramentas: 'ferramentas', limite: 'limite', [END]: END },
    )
    .addEdge('ferramentas', 'agente')
    .addEdge('limite', END)
    .compile({ checkpointer: d.checkpointer });
}
