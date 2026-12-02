import { anotherRound } from '../src/agents/attack.graph';
import { describePrefs } from '../src/agents/context';
import { quoteExists, stripClaims, stripInternalRefs, unlistedClaims, unsupportedClaims, verifiedClaims } from '../src/agents/claims';

// Caso real de 02/12/2026 (Nemotron 3 Ultra, gratuito): o redator inventou detalhes de dois projetos do Arsenal.
const corpus = JSON.stringify([
  { id: 2, titulo: 'GB Tracker', solucao: 'SaaS multitenant de acompanhamento de atletas de Jiu-Jitsu (Gracie Barra): progressão de faixas, frequência e avaliações.' },
  { id: 3, titulo: 'Huppers (geral)', solucao: 'Empresa de soluções inteligentes: integrações, IA aplicada, sistemas especialistas.' },
]);

describe('verificação de afirmações (o modelo cita, o código confere)', () => {
  it('aceita citação literal, mesmo com acento/pontuação diferente', () => {
    expect(quoteExists('SaaS multitenant de acompanhamento de atletas de Jiu-Jitsu', corpus)).toBe(true);
    expect(quoteExists('saas multitenant de acompanhamento de atletas de jiu jitsu', corpus)).toBe(true);
    expect(quoteExists('integrações, IA aplicada, sistemas especialistas', corpus)).toBe(true);
  });

  it('recusa citação inventada, parafraseada ou curta demais', () => {
    expect(quoteExists('implementei fluxos de cobrança e handoff humano', corpus)).toBe(false);
    expect(quoteExists('middlewares com webhooks idempotentes e orquestração de LLM', corpus)).toBe(false);
    expect(quoteExists('GB Tracker', corpus)).toBe(false); // nome do projeto sozinho não prova nada
    expect(quoteExists('', corpus)).toBe(false);
  });

  it('separa afirmações com e sem prova', () => {
    const out = unsupportedClaims(
      [
        { trecho: 'No GB Tracker, um SaaS multitenant de acompanhamento de atletas', fonte: 'SaaS multitenant de acompanhamento de atletas de Jiu-Jitsu' },
        { trecho: 'No GB Tracker implementei fluxos de cobrança e handoff humano', fonte: 'implementei fluxos de cobrança' },
        { trecho: 'já fiz esse trio exato na Huppers', fonte: '' },
      ],
      corpus,
    );
    expect(out).toEqual(['No GB Tracker implementei fluxos de cobrança e handoff humano', 'já fiz esse trio exato na Huppers']);
  });

  it('remove só as frases sem prova, preservando o resto', () => {
    const text =
      'O risco real aqui é cobrança duplicada.\n\nNo GB Tracker implementei fluxos de cobrança e handoff humano. Vou usar chave de idempotência nos webhooks.\n\nValor: R$ 2.500.';
    const r = stripClaims(text, ['No GB Tracker implementei fluxos de cobrança e handoff humano']);
    expect(r.removed).toHaveLength(1);
    expect(r.text).not.toMatch(/GB Tracker/);
    expect(r.text).toMatch(/Vou usar chave de idempotência/);
    expect(r.text).toMatch(/R\$ 2\.500/);
  });

  it('remove a afirmação mesmo reescrita, cortando só a oração (caso real da variante B)', () => {
    const text =
      'Seu CRM já roda em Node.js; o risco real não é apenas conectar as APIs, mas garantir que um pagamento confirmado não gere dois registros — experiência em integrações com idempotência me permite mitigar esse risco.\n\nPlano: spike de 2 dias.';
    const r = stripClaims(text, ['experiência prévia em integrações críticas me permite mitigar esse risco.']);
    expect(r.removed).toEqual(['experiência em integrações com idempotência me permite mitigar esse risco.']);
    expect(r.text).toBe(
      'Seu CRM já roda em Node.js; o risco real não é apenas conectar as APIs, mas garantir que um pagamento confirmado não gere dois registros.\n\nPlano: spike de 2 dias.',
    );
  });

  it('rede de segurança: pega afirmação que o crítico nem listou (caso real do Upwork)', () => {
    const text = [
      "Your stack (Next.js/React/Node/PostgreSQL) matches what I use daily. The difference: I've already built the hard parts you're describing — multi-tenancy, workflow engines, and AI pipelines — in real products.",
      'GB Tracker: a SaaS multitenant de acompanhamento de atletas.',
      'Na Huppers, atuei em integrações e sistemas especialistas com IA.',
      'I will design the tenant isolation model in week 1.',
    ].join('\n\n');
    const out = unlistedClaims(text, [], corpus);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatch(/what I use daily/);
    expect(out[1]).toMatch(/I've already built/);
    // o que o crítico provou com citação real não é removido
    expect(unlistedClaims(text, ["The difference: I've already built the hard parts you're describing — multi-tenancy, workflow engines, and AI pipelines — in real products."], corpus)).toHaveLength(1);
    expect(verifiedClaims([{ trecho: 'x', fonte: 'integrações, IA aplicada, sistemas especialistas' }, { trecho: 'y', fonte: 'inventado' }], corpus)).toEqual(['x']);
  });

  it('tira referências internas que vazaram para o texto (caso real do Workana)', () => {
    expect(stripInternalRefs('Experiência relevante: atuei na Huppers (id 3), com IA aplicada.\n1. Descoberta técnica. Valor: R$ 3.000.')).toBe(
      'Experiência relevante: atuei na Huppers, com IA aplicada.\n1. Descoberta técnica. Valor: R$ 3.000.',
    );
  });

  it('afirmação sem prova ganha uma rodada extra de revisão, mesmo com a cota apertada', () => {
    const deps = { minScore: 80, maxRounds: 1 };
    const ok = { variant: 'A', approach: '', text: '', price: '', timeline: '', critique: { nota: 90, problemas: [], pontosFortes: [] } };
    const lie = { ...ok, unsupported: ['já fiz esse trio exato'] };
    const weak = { ...ok, critique: { nota: 50, problemas: [], pontosFortes: [] } };
    expect(anotherRound([ok], 1, deps)).toBe(false);
    expect(anotherRound([weak], 1, deps)).toBe(false); // régua de qualidade respeita o máximo
    expect(anotherRound([lie], 1, deps)).toBe(true); // mentira não
    expect(anotherRound([lie], 2, deps)).toBe(false); // mas também não fica em loop
  });

  it('valor mínimo vai com moeda e conversão explícitas (caso real: BRL lido como USD)', () => {
    const d = describePrefs({ contrato: ['PJ'], remoto: true, valorMinimoHoraBRL: 100 });
    expect(d.valor_minimo_hora).toMatch(/R\$ 100\/h em reais/);
    expect(d.valor_minimo_hora).toMatch(/NÃO é US\$ 100/);
    expect(d.valorMinimoHoraBRL).toBeUndefined();
  });
});
