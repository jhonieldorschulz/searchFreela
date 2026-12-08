import { Injectable, Logger, Optional } from '@nestjs/common';
import { AIMessage, BaseMessage, HumanMessage, ToolMessage } from '@langchain/core/messages';
import { MemorySaver } from '@langchain/langgraph';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../db/database.service';
import { WorkRepo } from '../db/work.repo';
import { KnowledgeGraphService } from '../graph/knowledge-graph.service';
import { LlmService } from '../llm/llm.service';
import { AgentsService } from './agents.service';
import { AttackQueueService } from './attack-queue.service';
import { ChatModelLike, buildCopilotGraph } from './copilot.graph';
import { buildTools } from './tools';

export interface CopilotStep {
  tool: string;
  args: Record<string, unknown>;
  result?: string;
}

export interface CopilotReply {
  threadId: string;
  reply: string;
  steps: CopilotStep[];
}

const text = (m: BaseMessage) => (typeof m.content === 'string' ? m.content : m.content.map((c: any) => c.text ?? '').join(''));
const clean = (s: string) => s.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
// por tipo, não instanceof: o modelo pode devolver AIMessageChunk ou mensagens reidratadas do checkpointer
const kind = (m: BaseMessage) => m.getType();

@Injectable()
export class CopilotService {
  private readonly log = new Logger(CopilotService.name);
  private readonly memory = new MemorySaver();
  private app: ReturnType<typeof buildCopilotGraph> | null = null;

  constructor(
    private readonly db: DatabaseService,
    private readonly repo: WorkRepo,
    private readonly agents: AgentsService,
    private readonly graph: KnowledgeGraphService,
    private readonly llm: LlmService,
    @Optional() private readonly attacks?: AttackQueueService,
  ) {}

  tools() {
    return buildTools({ db: this.db, repo: this.repo, agents: this.agents, graph: this.graph, llm: this.llm, attacks: this.attacks });
  }

  /** Para testes: injeta um modelo falso. */
  useModel(model: ChatModelLike) {
    this.app = this.build(model);
  }

  private build(model: ChatModelLike) {
    return buildCopilotGraph({
      model,
      tools: this.tools(),
      checkpointer: this.memory,
      beforeModel: () => this.llm.assertBudgetFor(1),
      afterModel: () => this.llm.record(1),
      maxSteps: 6,
    });
  }

  async ask(message: string, threadId?: string): Promise<CopilotReply> {
    this.app ??= this.build(this.llm.chatModel('writer') as unknown as ChatModelLike);
    const id = threadId || randomUUID();
    const config = { configurable: { thread_id: id }, recursionLimit: 20 };
    const before = ((await this.app.getState(config)).values?.messages ?? []).length;
    const out = await this.app.invoke({ messages: [new HumanMessage(message)], passos: 0 }, config);
    const fresh: BaseMessage[] = out.messages.slice(before + 1);
    const steps: CopilotStep[] = [];
    const byCall = new Map<string, CopilotStep>();
    for (const m of fresh) {
      if (kind(m) === 'ai') {
        for (const c of (m as AIMessage).tool_calls ?? []) {
          const s: CopilotStep = { tool: c.name, args: c.args };
          steps.push(s);
          if (c.id) byCall.set(c.id, s);
        }
      }
      if (kind(m) === 'tool') {
        // casa pelo tool_call_id: com chamadas em paralelo, a ordem das respostas não é garantida
        const s = byCall.get((m as ToolMessage).tool_call_id) ?? steps.find((x) => x.result === undefined);
        if (s) s.result = text(m).slice(0, 600);
      }
    }
    const last = [...fresh].reverse().find((m) => kind(m) === 'ai' && clean(text(m)));
    const reply = last ? clean(text(last)) : 'Parei no limite de passos sem uma resposta final. Tente uma pergunta mais específica.';
    this.log.log(`Copiloto (${id.slice(0, 8)}): ${steps.length} ferramenta(s)`);
    return { threadId: id, reply, steps };
  }
}
