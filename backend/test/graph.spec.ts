process.env.DB_PATH = ':memory:';
import { AIMessage } from '@langchain/core/messages';
import { MemorySaver } from '@langchain/langgraph';
import { AgentsService } from '../src/agents/agents.service';
import { CopilotService } from '../src/agents/copilot.service';
import { buildTools } from '../src/agents/tools';
import { DatabaseService } from '../src/db/database.service';
import { WorkRepo } from '../src/db/work.repo';
import { KnowledgeGraphService } from '../src/graph/knowledge-graph.service';
import { SkillVocabulary } from '../src/graph/skills';
import { ProfileService } from '../src/scoring/profile.service';
import { buildCopilotGraph } from '../src/agents/copilot.graph';

describe('vocabulário de skills', () => {
  const v = new SkillVocabulary(['Integração', 'n8n']);
  it('canoniza apelidos e ignora acento/caixa', () => {
    expect(v.canonical('Node.js')).toBe('node');
    expect(v.canonical('integracao')).toBe('integração');
    expect(v.canonical('Rust')).toBe('rust');
  });
  it('extrai skills do texto respeitando fronteira de palavra', () => {
    const s = v.extract('Preciso integrar o Bling com minha loja Shopify via API REST e um chatbot no WhatsApp. Não é Javascript puro.');
    expect(s).toEqual(expect.arrayContaining(['erp', 'shopify', 'api', 'chatbot', 'whatsapp', 'javascript', 'integração']));
    expect(v.extract('restaurante')).not.toContain('api'); // "rest" dentro de outra palavra não conta
  });
});

describe('grafo de conhecimento', () => {
  const db = new DatabaseService();
  const repo = new WorkRepo(db);
  const profiles = new ProfileService(repo);
  const graph = new KnowledgeGraphService(db, repo, profiles);
  afterAll(() => db.onModuleDestroy());

  // Arsenal limpo e controlado
  for (const e of repo.listEvidence()) repo.deleteEvidence(e.id);
  const erp = repo.createEvidence({ title: 'Integração VTEX ↔ ERP', stack: ['vtex', 'erp', 'api'], solution: 'Sincronização de pedidos e estoque' });
  const gis = repo.createEvidence({ title: 'MapSmartGrid', stack: ['gis', 'leaflet'], solution: 'Mapa de rede elétrica' });

  const jobs = [
    { externalId: 'j1', title: 'Integrar Bling com Shopify', description: 'API de pedidos e estoque', tags: ['api', 'shopify'] },
    { externalId: 'j2', title: 'Integração ERP Omie com loja Shopify', description: 'sincronizar pedidos via API', tags: [] },
    { externalId: 'j3', title: 'Webhook Shopify para ERP', description: 'integração de estoque', tags: ['erp'] },
    { externalId: 'j4', title: 'Landing page em React', description: 'site simples', tags: ['react'] },
    { externalId: 'j5', title: 'Landing page com Tailwind e React', description: 'one page', tags: [] },
  ];
  const ids = db.upsert('workana', 'Workana', 'freela', jobs.map((j) => ({ ...j, url: `https://w/${j.externalId}` })));
  db.updateUser(ids[1], { status: 'ganho' });

  it('constrói nós e arestas tipados', () => {
    const r = graph.rebuild();
    expect(r.nodes).toBeGreaterThan(10);
    const st = graph.stats();
    expect(st.jobs).toBe(5);
    expect(st.skills).toBeGreaterThan(5);
  });

  it('GraphRAG: acha a prova certa, inclusive por skill vizinha', () => {
    const hits = graph.relevantEvidence(ids[0]);
    expect(hits[0].id).toBe(erp.id);
    // o job 1 não cita "erp", mas shopify/api co-ocorrem com erp nos outros jobs
    expect(hits[0].via.join(' ')).toMatch(/api/);
    expect(hits.find((h) => h.id === gis.id)).toBeUndefined();
  });

  it('jobs parecidos por 2 saltos, com desfecho', () => {
    const sim = graph.similarJobs(ids[0]);
    expect(sim.map((s) => s.id)).toContain(ids[1]);
    expect(sim.find((s) => s.id === ids[1])!.status).toBe('ganho');
    expect(sim.map((s) => s.id)).not.toContain(ids[3]);
  });

  it('terreno marca onde há prova e onde falta', () => {
    const t = graph.terrain();
    const shopify = t.find((r) => r.skill === 'shopify')!;
    expect(shopify.demanda).toBe(3);
    expect(t.find((r) => r.skill === 'erp')!.terreno).toBe('favoravel');
    expect(t.find((r) => r.skill === 'react')!.provas).toBe(0);
  });

  it('nichos separam e-commerce/integração de landing pages', () => {
    const n = graph.niches();
    const ecom = n.find((x) => x.skills.includes('shopify'))!;
    const lp = n.find((x) => x.skills.includes('landing page'))!;
    expect(ecom).toBeDefined();
    expect(lp).toBeDefined();
    expect(ecom).not.toBe(lp);
  });

  it('reconstrói sozinho quando entra prova nova', () => {
    graph.ensure();
    const before = graph.stats().builtAt;
    repo.createEvidence({ title: 'Landing de curso', stack: ['landing page', 'react'] });
    graph.ensure();
    expect(graph.relevantEvidence(ids[3])[0].title).toBe('Landing de curso');
    expect(graph.stats().builtAt).not.toBeNull();
    expect(before).not.toBeUndefined();
  });

  describe('ferramentas e copiloto', () => {
    const llm: any = {
      enabled: true, dailyLimit: 0, reserve: 0, remaining: () => null, assertBudgetFor: jest.fn(), record: jest.fn(),
      status: () => ({ provider: 'fake' }), structured: jest.fn(),
    };
    const agents = new AgentsService(db, repo, llm, profiles, graph);
    const tools = buildTools({ db, repo, agents, graph, llm });
    const byName = (n: string) => tools.find((t) => t.name === n)! as any;

    it('buscar_jobs e grafo_do_job devolvem JSON com dados reais', async () => {
      const r = JSON.parse(await byName('buscar_jobs').invoke({ busca: 'Shopify' }));
      expect(r.jobs.length).toBe(3);
      const g = JSON.parse(await byName('grafo_do_job').invoke({ id: ids[0] }));
      expect(g.provas[0].title).toBe('Integração VTEX ↔ ERP');
    });

    it('copiloto: agente → ferramenta → agente → resposta, com memória por thread', async () => {
      let n = 0;
      const seen: number[] = [];
      const model = {
        bindTools: () => ({
          invoke: async (msgs: any[]) => {
            seen.push(msgs.length);
            n++;
            // mesmo id em todas as respostas: o grafo não pode deixar o redutor apagar a chamada de ferramenta
            if (n === 1) return new AIMessage({ id: 'dup', content: '', tool_calls: [{ id: 't1', name: 'buscar_jobs', args: { classe: 'C' }, type: 'tool_call' }] });
            return new AIMessage({ id: 'dup', content: n === 2 ? '<think>ok</think>Ataque o job da Shopify.' : 'Lembro da conversa.' });
          },
        }),
      };
      const copilot = new CopilotService(db, repo, agents, graph, llm);
      copilot.useModel(model);
      const r = await copilot.ask('O que eu ataco hoje?');
      expect(r.steps).toHaveLength(1);
      expect(r.steps[0].tool).toBe('buscar_jobs');
      expect(r.steps[0].result).toContain('jobs');
      expect(r.reply).toBe('Ataque o job da Shopify.');
      expect(llm.record).toHaveBeenCalledTimes(2);
      const r2 = await copilot.ask('E depois?', r.threadId);
      expect(r2.reply).toBe('Lembro da conversa.');
      // 2º turno recebe o histórico (system + humano + ai + tool + ai + humano)
      expect(seen[2]).toBe(6);
    });

    it('chamadas em paralelo: cada passo recebe o resultado da própria ferramenta', async () => {
      let n = 0;
      const model = {
        bindTools: () => ({
          invoke: async () =>
            ++n === 1
              ? new AIMessage({ content: '', tool_calls: [
                  { id: 'a', name: 'grafo_do_job', args: { id: ids[0] }, type: 'tool_call' },
                  { id: 'b', name: 'funil', args: {}, type: 'tool_call' },
                ] })
              : new AIMessage({ content: 'ok' }),
        }),
      };
      const copilot = new CopilotService(db, repo, agents, graph, llm);
      copilot.useModel(model);
      const r = await copilot.ask('compare');
      expect(r.steps.map((s) => s.tool)).toEqual(['grafo_do_job', 'funil']);
      expect(r.steps[0].result).toContain('skills_sem_prova');
      expect(r.steps[1].result).not.toContain('skills_do_job');
      // "interessa" não é resultado: o grafo traduz o desfecho para o modelo não concluir errado
      const g = JSON.parse(r.steps[0].result!.length < 600 ? r.steps[0].result! : await byName('grafo_do_job').invoke({ id: ids[0] }));
      expect(g.jobs_parecidos.find((s: any) => s.status === 'ganho')?.desfecho).toBe('ganhou');
    });

    it('limite de passos fecha as chamadas pendentes', async () => {
      const model = {
        bindTools: () => ({ invoke: async () => new AIMessage({ content: '', tool_calls: [{ id: 'x', name: 'funil', args: {}, type: 'tool_call' }] }) }),
      };
      const app = buildCopilotGraph({ model, tools, checkpointer: new MemorySaver(), maxSteps: 2 });
      const out = await app.invoke({ messages: [{ role: 'user', content: 'loop' }] }, { configurable: { thread_id: 'l' } });
      const last = out.messages[out.messages.length - 1];
      expect(String(last.content)).toMatch(/limite de passos/);
      expect(out.messages.filter((m: any) => m._getType?.() === 'tool' || m.getType?.() === 'tool').length).toBe(2);
    });
  });
});
