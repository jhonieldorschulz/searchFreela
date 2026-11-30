import { keywordScore } from '../src/scoring/keyword-scorer';
import { Profile } from '../src/scoring/profile';
import * as fs from 'node:fs';
import * as path from 'node:path';

const profile: Profile = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'config', 'profile.json'), 'utf-8'));

describe('keywordScore', () => {
  it('freela compatível pontua alto e explica', () => {
    const r = keywordScore({ kind: 'freela', title: 'Integração ERP com Spring Boot e Angular', description: 'API REST em Java', tags: ['Kotlin'] }, profile);
    expect(r.score).toBeGreaterThanOrEqual(60);
    expect(r.reasons.join(' ')).toMatch(/spring boot/);
  });

  it('palavras negativas derrubam a nota', () => {
    const r = keywordScore({ kind: 'freela', title: 'Loja WordPress Elementor', description: 'designer gráfico' }, profile);
    expect(r.score).toBeLessThan(10);
  });

  it('vaga PJ remota ganha bônus; restrição de país perde', () => {
    const pj = keywordScore({ kind: 'vaga', title: 'Dev Python', contract: 'PJ', location: 'Remoto' }, profile);
    const us = keywordScore({ kind: 'vaga', title: 'Dev Python', contract: 'Full Time', location: 'USA only' }, profile);
    expect(pj.score).toBeGreaterThan(us.score);
  });

  it('edital de smart grid casa com o MapSmartGrid', () => {
    const r = keywordScore({ kind: 'edital', title: 'P&D ANEEL: redes inteligentes e geração distribuída', description: 'Para empresas' }, profile);
    expect(r.score).toBeGreaterThanOrEqual(50);
    expect(r.reasons.join(' ')).toMatch(/MapSmartGrid/);
  });

  it('prazo vencido limita a nota', () => {
    const r = keywordScore({ kind: 'edital', title: 'Smart grid', deadline: '2020-01-01T00:00:00Z' }, profile);
    expect(r.score).toBeLessThanOrEqual(5);
  });
});
