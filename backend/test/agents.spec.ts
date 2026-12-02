process.env.DB_PATH = ':memory:';
import { KnowledgeGraphService } from '../src/graph/knowledge-graph.service';
import { AgentsService } from '../src/agents/agents.service';
import { platformFormat } from '../src/agents/context';
import { extractBids, extractPageText } from '../src/collectors/detail';
import * as detail from '../src/collectors/detail';
import { DatabaseService } from '../src/db/database.service';
import { WorkRepo } from '../src/db/work.repo';
import { attackScore, classOf } from '../src/scoring/classes';
import { ProfileService } from '../src/scoring/profile.service';

describe('classes de ataque', () => {
  it('classifica pela mesma regra em todo o sistema', () => {
    expect(classOf(70)).toBe('A');
    expect(classOf(69)).toBe('B');
    expect(classOf(50)).toBe('B');
    expect(classOf(49)).toBe('C');
  });

  it('nota de ataque derruba quando a chance é baixa', () => {
    expect(attackScore(90, 90)).toBe(90);
    expect(attackScore(95, 20)).toBeLessThan(50);
  });
});

describe('batedor (página do job)', () => {
  it('extrai texto sem scripts e conta propostas', () => {
    const html = `<html><head><title>Job X</title><script>var a=1</script></head>
      <body><nav>menu</nav><main><h1>Integração ERP</h1><p>Propostas: 14</p><style>.x{}</style></main></body></html>`;
    const text = extractPageText(html);
    expect(text).toContain('Integração ERP');
    expect(text).not.toContain('var a');
    expect(text).not.toContain('menu');
    expect(extractBids(text)).toBe(14);
  });

  it('entende os formatos em inglês', () => {
    expect(extractBids('23 freelancers are bidding on average $250')).toBe(23);
    expect(extractBids('Proposals: 10 to 15')).toBe(10);
    expect(extractBids('sem informação')).toBeNull();
  });
});

describe('formato por plataforma', () => {
  const base = { id: '1', title: 'Build API', tags: [], firstSeenAt: '', lastSeenAt: '', status: 'novo', score: 0, scoreReasons: [], classe: 'C', externalId: 'x', url: 'u', kind: 'freela' } as any;
  it('Upwork em inglês, Workana em português', () => {
    expect(platformFormat({ ...base, source: 'manual', sourceName: 'Upwork' }).idioma).toBe('en');
    expect(platformFormat({ ...base, source: 'workana', sourceName: 'Workana' }).idioma).toBe('pt-BR');
  });
});

describe('funil e arsenal (WorkRepo)', () => {
  const db = new DatabaseService();
  const repo = new WorkRepo(db);
  afterAll(() => db.onModuleDestroy());

  it('migrações são idempotentes e registram versão', () => {
    const v = db.db.prepare('SELECT MAX(version) v FROM schema_version').get() as any;
    expect(v.v).toBeGreaterThanOrEqual(2);
  });

  it('rascunho → enviada → resposta aparece no funil', () => {
    const [id] = db.upsert('workana', 'Workana', 'freela', [{ externalId: 'j1', title: 'API Node', url: 'u', bids: 3 }]);
    expect(db.get(id)?.bids).toBe(3);
    const drafts = repo.replaceDrafts(id, [
      { variant: 'A', text: 'texto A' },
      { variant: 'B', text: 'texto B' },
    ]);
    expect(drafts).toHaveLength(2);
    expect(db.get(id)?.hasDraft).toBe(true);
    const a = drafts.find((d) => d.variant === 'A')!;
    repo.markSent(a.id);
    expect(repo.proposalsFor(id).map((p) => p.status)).toEqual(['enviada']);
    repo.addEvent(id, 'respondida');
    const f = repo.funnel(30);
    expect(f.sent).toBe(1);
    expect(f.replied).toBe(1);
    expect(f.byVariant[0]).toMatchObject({ variant: 'A', sent: 1, replied: 1 });
    expect(repo.winningExamples()[0].text).toBe('texto A');
  });

  it('CRUD de evidências', () => {
    const e = repo.createEvidence({ title: 'Integração VTEX', stack: ['vtex', 'node'], links: ['https://x'] });
    expect(repo.updateEvidence(e.id, { result: 'menos 80% de retrabalho' })?.result).toBe('menos 80% de retrabalho');
    expect(repo.listEvidence().some((x) => x.id === e.id)).toBe(true);
    expect(repo.deleteEvidence(e.id)).toBe(true);
  });
});

describe('pipeline de ataque (LLM simulado)', () => {
  const db = new DatabaseService();
  const repo = new WorkRepo(db);
  const profiles = new ProfileService(repo);
  afterAll(() => db.onModuleDestroy());

  const strategy = {
    resumo: 'Cliente quer integrar ERP com loja.', dorDoCliente: 'pedidos manuais', requisitosOcultos: [], riscos: [],
    sinaisDoCliente: '', propostasConcorrentes: 4, adequacao: 90, chanceVitoria: 80, decisao: 'atacar', motivo: 'nicho forte',
    angulo: 'integrações', evidenciasRelevantes: [9999], perguntasInteligentes: ['Qual ERP?'], precoSugerido: 'R$ 3.000', prazoSugerido: '10 dias',
  };
  const calls: string[] = [];
  let critiqueScore = 85;
  const llm: any = {
    enabled: true,
    dailyLimit: 0,
    reserve: 0,
    remaining: () => null,
    assertBudgetFor: () => undefined,
    structured: jest.fn(async (c: any) => {
      const shape = Object.keys(c.schema.shape);
      calls.push(shape[0]);
      if (shape.includes('chanceVitoria')) return strategy;
      if (shape.includes('variantes')) {
        return { variantes: [
          { nome: 'A', abordagem: 'diagnóstico', texto: 'Vi que os pedidos são lançados à mão…', preco: 'R$ 3.000', prazo: '10 dias' },
          { nome: 'B', abordagem: 'prova', texto: 'Já integrei VTEX a ERP… me chame no whatsapp 45 99999-1234', preco: 'R$ 2.800', prazo: '8 dias' },
        ] };
      }
      const variants = [...c.user.matchAll(/<variante nome="(\w)">/g)].map((m: any) => m[1]);
      return { avaliacoes: variants.map((v: string) => ({
        variante: v, nota: critiqueScore, problemas: [], pontosFortes: ['gancho'], inventouExperiencia: false,
        versaoRevisada: `Versão revisada ${v} sem contato.`,
        // a afirmação de B vem com citação real do arsenal: verificada, não força rodada extra
        afirmacoes: v === 'B' ? [{ trecho: 'Já integrei VTEX a ERP', fonte: 'integrações ERP/e-commerce' }] : [],
      })) };
    }),
  };
  const agents = new AgentsService(db, repo, llm, profiles, new KnowledgeGraphService(db, repo, profiles));

  it('batedor → estrategista → redator → crítico gera 2 propostas e move para "interessa"', async () => {
    jest.spyOn(detail, 'fetchJobPage').mockResolvedValue({ text: 'Propostas: 4', bids: 4 });
    const [id] = db.upsert('workana', 'Workana', 'freela', [{ externalId: 'erp', title: 'Integrar ERP', url: 'https://w/erp' }]);
    const st = await agents.attack(id);
    expect(st.stage).toBe('pronto');
    const it = db.get(id)!;
    expect(it.status).toBe('interessa');
    expect(it.llmScore).toBe(attackScore(90, 80));
    expect(it.classe).toBe('A');
    expect(it.bids).toBe(4);
    const props = repo.proposalsFor(id);
    expect(props).toHaveLength(2);
    expect(props[0].critiqueScore).toBe(85);
    // a variante B tinha WhatsApp/telefone: o guarda de saída forçou a versão revisada
    expect(props.find((p) => p.variant === 'B')!.text).toBe('Versão revisada B sem contato.');
    expect(props.find((p) => p.variant === 'A')!.text).toContain('pedidos');
    // estrategista + redator + 1 crítico em lote = 3 chamadas
    expect(calls).toEqual(['resumo', 'variantes', 'avaliacoes']);
    // ids de evidência inexistentes são descartados (o agente não pode citar prova que não existe)
    expect(repo.getIntel(id)?.analysis.evidenciasRelevantes).toEqual([]);
  });

  it('crítico abaixo da régua dispara nova rodada (laço do grafo)', async () => {
    calls.length = 0;
    critiqueScore = 50;
    const [id] = db.upsert('workana', 'Workana', 'freela', [{ externalId: 'api2', title: 'API', url: 'https://w/api2' }]);
    expect((await agents.attack(id)).stage).toBe('pronto');
    expect(calls.filter((c) => c === 'avaliacoes')).toHaveLength(2);
    critiqueScore = 85;
  });

  it('decisão "ignorar" não gera proposta, a menos que forçado', async () => {
    strategy.decisao = 'ignorar';
    const [id] = db.upsert('workana', 'Workana', 'freela', [{ externalId: 'logo', title: 'Logo', url: 'https://w/logo' }]);
    expect((await agents.attack(id)).stage).toBe('ignorado');
    expect(repo.proposalsFor(id)).toHaveLength(0);
    expect((await agents.attack(id, true)).stage).toBe('pronto');
  });
});
