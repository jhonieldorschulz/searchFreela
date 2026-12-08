process.env.DB_PATH = ':memory:';
process.env.ATTACK_CONCURRENCY = '2';
import { AttackQueueService } from '../src/agents/attack-queue.service';
import { DatabaseService } from '../src/db/database.service';
import { WorkRepo } from '../src/db/work.repo';
import { LlmBudgetError } from '../src/llm/provider';

/** Ataque falso controlável: cada chamada fica pendente até o teste resolver ou rejeitar. */
function fakeAgents() {
  const pending = new Map<string, { resolve: (stage: string) => void; reject: (e: Error) => void; signal?: AbortSignal; onStage?: (s: string) => void }>();
  const calls: string[] = [];
  const agents: any = {
    attack: jest.fn((itemId: string, _force: boolean, opts: any = {}) => {
      calls.push(itemId);
      return new Promise((res, rej) => {
        pending.set(itemId, {
          resolve: (stage) => res({ stage, startedAt: new Date().toISOString() }),
          reject: rej, signal: opts.signal, onStage: opts.onStage,
        });
      });
    }),
  };
  return { agents, pending, calls };
}

const flush = () => new Promise((r) => setImmediate(r));

describe('esteira de ataques', () => {
  let db: DatabaseService;
  let repo: WorkRepo;
  let remaining: number | null;
  let llm: any;

  beforeEach(() => {
    db = new DatabaseService();
    repo = new WorkRepo(db);
    remaining = null;
    llm = { enabled: true, dailyLimit: 0, reserve: 0, remaining: () => remaining, status: () => ({ remaining, dailyLimit: 0, usedToday: 0 }) };
  });
  afterEach(() => db.onModuleDestroy());

  const jobs = (n: number) =>
    db.upsert('workana', 'Workana', 'freela', Array.from({ length: n }, (_, i) => ({ externalId: `j${i}`, title: `Job ${i}`, url: `https://w/${i}` })));

  it('enfileira na hora e roda no máximo N em paralelo, puxando o próximo quando um termina', async () => {
    const { agents, pending, calls } = fakeAgents();
    const q = new AttackQueueService(db, repo, agents, llm);
    const ids = jobs(4);
    const r = q.enqueue(ids);
    expect(r.queued).toHaveLength(4);
    expect(calls).toEqual(ids.slice(0, 2));
    let b = q.board();
    expect(b.running).toBe(2);
    expect(b.queued).toBe(2);
    expect(b.jobs.find((j) => j.itemId === ids[2])?.position).toBe(1);

    pending.get(ids[0])!.onStage!('redator');
    expect(repo.latestAttack(ids[0])?.stage).toBe('redator');
    pending.get(ids[0])!.resolve('pronto');
    await flush();
    expect(calls).toEqual(ids.slice(0, 3));
    expect(repo.latestAttack(ids[0])?.status).toBe('pronto');
    expect(q.stateFor(ids[0])?.stage).toBe('pronto');
    b = q.board();
    expect(b.running).toBe(2);
    expect(b.queued).toBe(1);
  });

  it('não duplica um job que já está na esteira', () => {
    const { agents } = fakeAgents();
    const q = new AttackQueueService(db, repo, agents, llm);
    const [id] = jobs(1);
    q.enqueue([id]);
    const r = q.enqueue([id, 'nao-existe']);
    expect(r.queued).toHaveLength(0);
    expect(r.skipped.map((s) => s.motivo)).toEqual(['Já está sendo processado', 'Job não encontrado']);
  });

  it('cancela da fila e em execução (o sinal aborta o grafo)', async () => {
    const { agents, pending } = fakeAgents();
    const q = new AttackQueueService(db, repo, agents, llm);
    const ids = jobs(3);
    const { queued } = q.enqueue(ids);
    expect(q.cancel(queued[2].id).status).toBe('cancelado');
    expect(q.cancel(queued[0].id).status).toBe('cancelado');
    expect(pending.get(ids[0])!.signal!.aborted).toBe(true);
    await flush();
    expect(repo.latestAttack(ids[0])?.status).toBe('cancelado');
    // a vaga liberada não puxa o cancelado da fila
    expect(agents.attack).toHaveBeenCalledTimes(2);
  });

  it('falha passageira volta para a fila uma vez; na segunda vira erro', async () => {
    const { agents, pending } = fakeAgents();
    const q = new AttackQueueService(db, repo, agents, llm);
    const [id] = jobs(1);
    q.enqueue([id]);
    pending.get(id)!.reject(new Error('429 upstream'));
    await flush();
    expect(agents.attack).toHaveBeenCalledTimes(2);
    expect(repo.latestAttack(id)?.attempts).toBe(2);
    pending.get(id)!.reject(new Error('429 upstream'));
    await flush();
    const j = repo.latestAttack(id)!;
    expect(j.status).toBe('erro');
    expect(j.error).toContain('429');
    // nova tentativa manual
    expect(q.retry(j.id).queued).toHaveLength(1);
  });

  it('cota esgotada não é repetida: vira erro e a fila pausa', async () => {
    const { agents, pending } = fakeAgents();
    const q = new AttackQueueService(db, repo, agents, llm);
    const ids = jobs(3);
    q.enqueue(ids);
    pending.get(ids[0])!.reject(new LlmBudgetError('cota'));
    remaining = 1;
    await flush();
    expect(repo.latestAttack(ids[0])?.status).toBe('erro');
    expect(agents.attack).toHaveBeenCalledTimes(2);
    expect(q.board().paused).toBe('cota');
    remaining = null;
    q.pump();
    expect(agents.attack).toHaveBeenCalledTimes(3);
  });

  it('timeout tira o job de "rodando" mesmo se o grafo travar', async () => {
    process.env.ATTACK_TIMEOUT_MIN = '1';
    process.env.ATTACK_MAX_ATTEMPTS = '1';
    jest.useFakeTimers();
    try {
      const { agents } = fakeAgents();
      const q = new AttackQueueService(db, repo, agents, llm);
      const [id] = jobs(1);
      q.enqueue([id]);
      jest.advanceTimersByTime(61000);
      await Promise.resolve();
      await Promise.resolve();
      jest.useRealTimers();
      await flush();
      const j = repo.latestAttack(id)!;
      expect(j.status).toBe('erro');
      expect(j.error).toContain('1 min');
    } finally {
      jest.useRealTimers();
      delete process.env.ATTACK_TIMEOUT_MIN;
      delete process.env.ATTACK_MAX_ATTEMPTS;
    }
  });

  it('runAndWait espera o desfecho (ferramenta do copiloto/MCP)', async () => {
    const { agents, pending } = fakeAgents();
    const q = new AttackQueueService(db, repo, agents, llm);
    const [id] = jobs(1);
    const p = q.runAndWait(id);
    await flush();
    pending.get(id)!.resolve('ignorado');
    expect((await p).stage).toBe('ignorado');
  });

  it('jobs que estavam rodando quando o processo caiu voltam para a fila', () => {
    const [id] = jobs(1);
    const j = repo.enqueueAttack(id);
    repo.markAttackRunning(j.id);
    const { agents } = fakeAgents();
    const q = new AttackQueueService(db, repo, agents, llm);
    q.onApplicationBootstrap();
    try {
      expect(agents.attack).toHaveBeenCalledTimes(1);
      expect(repo.getAttack(j.id)?.status).toBe('rodando');
      expect(repo.getAttack(j.id)?.attempts).toBe(2);
    } finally {
      q.onModuleDestroy();
    }
  });

  it('sem despachante (MCP/CLI) só enfileira', () => {
    process.env.ATTACK_WORKER = 'off';
    try {
      const { agents } = fakeAgents();
      const q = new AttackQueueService(db, repo, agents, llm);
      const [id] = jobs(1);
      q.enqueue([id]);
      expect(agents.attack).not.toHaveBeenCalled();
      expect(repo.latestAttack(id)?.status).toBe('fila');
    } finally {
      delete process.env.ATTACK_WORKER;
    }
  });

  it('propostas prontas: só itens ativos com rascunho, melhor variante primeiro', () => {
    const [a, b, c] = jobs(3);
    repo.replaceDrafts(a, [{ variant: 'A', text: 'a', critiqueScore: 70 }, { variant: 'B', text: 'b', critiqueScore: 90 }]);
    repo.replaceDrafts(b, [{ variant: 'A', text: 'x' }]);
    db.updateUser(b, { status: 'descartado' });
    const ready = repo.readyToSend();
    expect(ready.map((r) => r.itemId)).toEqual([a]);
    expect(ready[0].proposals.map((p) => p.variant)).toEqual(['B', 'A']);
    expect(c).toBeDefined();
  });
});
