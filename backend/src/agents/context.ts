import { Item } from '../common/types';
import { Evidence } from '../db/work.repo';
import { FullProfile } from '../scoring/profile.service';
import { fenceUntrusted } from '../security/guards';
import { parseBudget } from './budget';

export interface PlatformFormat {
  idioma: 'pt-BR' | 'en';
  maxChars: number;
  dicas: string;
}

/** Como cada plataforma lê uma proposta (idioma, tamanho e costumes). */
export function platformFormat(item: Item): PlatformFormat {
  const isEnglish = /[a-z]/i.test(item.title) && !/[ãõçáéíóúâêô]/i.test(`${item.title} ${item.description ?? ''}`);
  const platform = item.source === 'manual' ? item.sourceName.toLowerCase().replace(/\.com$/, '') : item.source;
  switch (platform) {
    case 'workana':
      return {
        idioma: 'pt-BR', maxChars: 2500,
        dicas: 'Workana mostra só as primeiras ~2 linhas na lista do cliente: o gancho decide se ele abre. Valor e prazo vão em campos próprios; cite-os no texto só se ajudar. Sem links externos de contato (proibido pela plataforma).',
      };
    case '99freelas':
      return {
        idioma: 'pt-BR', maxChars: 2000,
        dicas: '99Freelas proíbe troca de contatos antes da contratação. Texto curto, direto, com plano em etapas. Valor e prazo vão nos campos da proposta.',
      };
    case 'freelancer':
      return {
        idioma: isEnglish ? 'en' : 'pt-BR', maxChars: 1500,
        dicas: 'Freelancer.com: clientes recebem dezenas de lances genéricos em minutos. Comece citando um detalhe específico do projeto. Lance (bid) e prazo em campos próprios.',
      };
    case 'upwork':
      return {
        idioma: 'en', maxChars: 2200,
        dicas: 'Upwork mostra ~200 caracteres no preview: a primeira frase precisa provar que você leu o job. Sem saudações genéricas ("Dear Sir"). Responda às perguntas de triagem do cliente se houver.',
      };
    default:
      return {
        idioma: isEnglish ? 'en' : 'pt-BR', maxChars: 2000,
        dicas: 'Seja específico, curto e mostre prova concreta.',
      };
  }
}

/** Dossiê estável (perfil + arsenal), reaproveitado por cache em todas as chamadas dos agentes. */
/**
 * Preferências em texto explícito. No teste real, o modelo leu "valorMinimoHoraBRL: 100" como US$ 100/h
 * e propôs o triplo do teto do cliente no Upwork. Moeda e conversão vão escritas por extenso.
 */
export function describePrefs(p: FullProfile['preferencias']) {
  const rate = Number(process.env.USD_BRL ?? 5.5);
  const min = p?.valorMinimoHoraBRL;
  return {
    ...p,
    valorMinimoHoraBRL: undefined,
    valor_minimo_hora: min
      ? `R$ ${min}/h em reais (≈ US$ ${Math.round(min / rate)}/h; NÃO é US$ ${min}/h). Em plataformas em dólar, use a faixa do cliente.`
      : undefined,
  };
}

export function buildDossier(profile: FullProfile, evidence: Evidence[]): string {
  const ev = evidence.map((e) => ({
    id: e.id, titulo: e.title, tipo: e.type, problema: e.problem, solucao: e.solution, resultado: e.result,
    stack: e.stack, links: e.links, cliente: e.client, resumo_en: e.summaryEn,
  }));
  return [
    '<perfil>',
    JSON.stringify(
      {
        nome: profile.nome, resumo: profile.resumo, posicionamento: profile.posicionamento, skills: profile.skills,
        preferencias: describePrefs(profile.preferencias), links: profile.links,
      },
      null,
      1,
    ),
    '</perfil>',
    '<arsenal descricao="Evidências REAIS de trabalho já feito. É a única fonte de prova permitida nas propostas.">',
    JSON.stringify(ev, null, 1),
    '</arsenal>',
  ].join('\n');
}

/** Faixa do cliente lida por código, por extenso, para o modelo não trocar moeda nem errar separador. */
export function describeBudget(item: Item): string {
  const b = parseBudget(item.budget);
  if (!b) return '';
  const faixa = [b.min !== null ? `mínimo ${b.min}` : '', b.max !== null ? `máximo ${b.max}` : ''].filter(Boolean).join(', ');
  return `<lance moeda="${b.currency}" tipo="${b.hourly ? 'por hora' : 'valor fixo'}">O campo de lance da plataforma aceita só número, em ${b.currency}` +
    `${faixa ? ` (${faixa})` : ''}. Sugira o valor nessa moeda e dentro dessa faixa, escrito sem separador de milhar (ex.: ${b.currency} ${b.min ?? b.max}).</lance>`;
}

export function describeItem(item: Item, pageText?: string): string {
  return [
    '<job>',
    JSON.stringify(
      {
        plataforma: item.sourceName, titulo: item.title, cliente: item.company, orcamento: item.budget, tipo_contrato: item.contract,
        local: item.location, tags: item.tags, publicado_em: item.publishedAt, visto_em: item.firstSeenAt, prazo: item.deadline,
        propostas_concorrentes: item.bids, link: item.url, descricao_resumida: fenceUntrusted(item.description),
      },
      null,
      1,
    ),
    '</job>',
    describeBudget(item),
    pageText ? `<pagina_do_job>\n${fenceUntrusted(pageText)}\n</pagina_do_job>` : '',
  ].join('\n');
}
