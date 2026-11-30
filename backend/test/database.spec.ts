process.env.DB_PATH = ':memory:';
import { DatabaseService } from '../src/db/database.service';

describe('DatabaseService', () => {
  const db = new DatabaseService();
  afterAll(() => db.onModuleDestroy());

  it('upsert devolve só os novos e não duplica', () => {
    const a = db.upsert('s', 'S', 'freela', [{ externalId: '1', title: 'A', url: 'u1' }, { externalId: '1', title: 'A', url: 'u1' }]);
    expect(a).toHaveLength(1);
    const b = db.upsert('s', 'S', 'freela', [{ externalId: '1', title: 'A2', url: 'u1' }, { externalId: '2', title: 'B', url: 'u2' }]);
    expect(b).toHaveLength(1);
    expect(db.get(a[0])?.title).toBe('A2');
  });

  it('filtra, ordena por nota e atualiza status', () => {
    const [id] = db.upsert('t', 'T', 'edital', [{ externalId: 'x', title: 'Edital smart grid', url: 'u' }]);
    db.setScore(id, 80, ['ok']);
    expect(db.query({ kind: 'edital' }).items[0].id).toBe(id);
    expect(db.query({ q: 'smart' }).total).toBe(1);
    db.updateUser(id, { status: 'descartado' });
    expect(db.query({ status: 'ativos', kind: 'edital' }).total).toBe(0);
    expect(db.stats().length).toBeGreaterThan(0);
  });

  it('registra execuções por fonte', () => {
    const r = db.startRun('s');
    db.finishRun(r, false, 0, 0, 'HTTP 403');
    expect(db.lastRuns()['s']).toMatchObject({ ok: false, error: 'HTTP 403', totalItems: 2 });
  });
});
