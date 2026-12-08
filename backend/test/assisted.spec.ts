process.env.DB_PATH = ':memory:';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { CollectService } from '../src/collectors/collect.service';
import { HttpError } from '../src/collectors/http';
import { DatabaseService } from '../src/db/database.service';
import { WorkRepo } from '../src/db/work.repo';
import { ProfileService } from '../src/scoring/profile.service';

const fixture = fs.readFileSync(path.join(__dirname, 'fixtures', 'workana.html'), 'utf-8');
const LISTING = 'https://www.workana.com/jobs?category=it-programming&language=pt';

describe('coleta assistida (sites que barram robôs)', () => {
  let db: DatabaseService;
  let repo: WorkRepo;
  let svc: CollectService;
  const attacks = { autoEnqueue: jest.fn(() => 0) };

  beforeEach(() => {
    db = new DatabaseService();
    repo = new WorkRepo(db);
    const llm: any = { canRun: () => false };
    const alerts: any = { minScore: 999, send: async () => false };
    svc = new CollectService(db, llm, alerts, {} as any, new ProfileService(repo), attacks as any, repo);
    // nenhuma outra fonte vai à rede neste teste
    for (const c of svc.collectors) c.enabled = c.id === 'workana';
  });
  afterEach(() => db.onModuleDestroy());

  it('importa a página enviada pelo favorito com o mesmo parser e nota os jobs', async () => {
    const r = svc.importPage(LISTING, fixture);
    expect(r.source).toBe('workana');
    expect(r.found).toBeGreaterThan(0);
    expect(r.newCount).toBe(r.found);
    const items = db.query({ source: 'workana', pageSize: 50 }).items;
    expect(items).toHaveLength(r.found);
    expect(items.every((i) => typeof i.score === 'number')).toBe(true);
    // a segunda vez não duplica
    expect(svc.importPage(LISTING, fixture).newCount).toBe(0);
    expect(db.lastRuns().workana.ok).toBe(true);
    await new Promise((res) => setImmediate(res));
    expect(attacks.autoEnqueue).toHaveBeenCalled();
  });

  it('recusa site sem coleta assistida e página sem jobs', () => {
    expect(() => svc.importPage('https://exemplo.com/jobs', fixture)).toThrow(/não tem coleta assistida/);
    expect(() => svc.importPage(LISTING, '<html>login</html>')).toThrow(/Não achei jobs/);
    expect(() => svc.importPage('nada', fixture)).toThrow(/inválido/);
  });

  it('403 marca a fonte como bloqueada, explica e a coleta agendada descansa', async () => {
    const wk = svc.collectors.find((c) => c.id === 'workana')!;
    const collect = jest.fn(async () => {
      throw new HttpError(403, LISTING);
    });
    wk.collect = collect;
    const first = await svc.run();
    expect(first.sources[0].error).toMatch(/anti-robô.*coleta assistida/);
    expect(svc.blockedSince('workana')).not.toBeNull();
    // agendada: pula a fonte bloqueada
    const second = await svc.run();
    expect(second.sources).toHaveLength(0);
    expect(collect).toHaveBeenCalledTimes(1);
    // pedido explícito daquela fonte: tenta de novo
    await svc.run('workana');
    expect(collect).toHaveBeenCalledTimes(2);
  });

  it('volta a coletar sozinha quando o bloqueio some', async () => {
    const wk = svc.collectors.find((c) => c.id === 'workana')!;
    repo.setKv('blocked:workana', new Date(Date.now() - 7 * 3600000).toISOString());
    expect(svc.blockedSince('workana')).toBeNull();
    wk.collect = async () => wk.assisted!.parse(fixture);
    const r = await svc.run();
    expect(r.sources[0].ok).toBe(true);
    expect(repo.getKv('blocked:workana')).toBeNull();
  });
});
