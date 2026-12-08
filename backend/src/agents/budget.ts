/**
 * Lance (bid) que a plataforma aceita: número puro, na moeda do projeto, dentro da faixa do cliente.
 *
 * Por que existe: o redator escrevia "INR 25,000". Com o navegador em pt-BR, o campo do Freelancer.com leu a
 * vírgula como decimal e virou ₹25,00, abaixo do mínimo de ₹12.500. Aqui o modelo sugere, o código confere:
 * a moeda vem do orçamento do job e o valor é encaixado na faixa publicada.
 */

export interface Budget {
  currency: string;
  min: number | null;
  max: number | null;
  hourly: boolean;
}

export interface Bid {
  amount: number;
  currency: string;
  hourly: boolean;
  /** Prazo em dias corridos, o que o campo "delivered in N days" pede. */
  days: number | null;
  /** O que o código mudou em relação à sugestão do modelo (vai para os pontos de revisão). */
  adjusted?: string;
}

const SYMBOLS: [RegExp, string][] = [
  [/R\$/, 'BRL'], [/US\$|\$\s*USD|USD/i, 'USD'], [/₹|INR|Rs\.?/i, 'INR'], [/€|EUR/i, 'EUR'], [/£|GBP/i, 'GBP'],
  [/AUD|A\$/i, 'AUD'], [/CAD|C\$/i, 'CAD'], [/NZD/i, 'NZD'], [/SGD/i, 'SGD'], [/HKD/i, 'HKD'], [/\$/, 'USD'],
];

export function currencyOf(text?: string | null): string | null {
  if (!text) return null;
  for (const [re, code] of SYMBOLS) if (re.test(text)) return code;
  return null;
}

/**
 * Lê um número escrito em qualquer convenção: "25,000" (en), "25.000" (pt), "25.000,50", "1,5k", "12 500".
 * Ponto ou vírgula seguidos de exatamente 3 dígitos no fim são separador de milhar.
 */
export function parseAmount(text?: string | null): number | null {
  if (!text) return null;
  const m = text.replace(/ /g, ' ').match(/\d[\d.,\s]*(?:\s?[kK]\b)?/);
  if (!m) return null;
  let s = m[0].trim();
  const kilo = /[kK]$/.test(s);
  s = s.replace(/\s?[kK]$/, '').replace(/\s+(?=\d{3}\b)/g, '').trim();
  const lastSep = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','));
  if (lastSep >= 0) {
    const decimals = s.length - lastSep - 1;
    const intPart = s.slice(0, lastSep).replace(/[.,\s]/g, '');
    s = decimals === 3 && !kilo ? intPart + s.slice(lastSep + 1) : `${intPart}.${s.slice(lastSep + 1)}`;
  }
  const n = Number(s.replace(/[^\d.]/g, ''));
  if (!Number.isFinite(n) || n <= 0) return null;
  return kilo ? n * 1000 : n;
}

/** "INR 12500 - 37500", "USD 15 - 25/h", "R$ 1.000 a 3.000", "USD 50 - ?/h". */
export function parseBudget(text?: string | null): Budget | null {
  if (!text) return null;
  const currency = currencyOf(text);
  if (!currency) return null;
  const hourly = /\/\s*h|por hora|hourly|\/hr/i.test(text);
  const parts = text.split(/\s[-–]\s|\s+a\s+|\s+to\s+|-(?=\s*[\d?])/i);
  const nums = parts.map((p) => (/\?/.test(p) && !/\d/.test(p) ? null : parseAmount(p)));
  const min = nums[0] ?? null;
  const max = nums.length > 1 ? nums[nums.length - 1] ?? null : min;
  if (min === null && max === null) return null;
  return { currency, min, max: max !== null && min !== null && max < min ? null : max, hourly };
}

/**
 * Prazo em dias a partir de "10 dias", "2 semanas", "1 mês" ou "24h first pass, 3 days final".
 * Com várias etapas, vale a entrega final (o maior prazo). Null se não der para saber.
 */
export function parseDays(text?: string | null): number | null {
  if (!text) return null;
  const unit = /(\d+(?:[.,]\d+)?)\s*(dias?|days?|semanas?|weeks?|m[eê]s(?:es)?|months?|horas?|hours?|hrs?|h)(?![a-zà-ú])/gi;
  const found = [...text.matchAll(unit)].map((m) => {
    const n = Number(m[1].replace(',', '.'));
    const u = m[2].toLowerCase();
    if (/^(semana|week)/.test(u)) return n * 7;
    if (/^(m[eê]s|month)/.test(u)) return n * 30;
    if (/^(hora|hour|hr|h$)/.test(u)) return n / 24;
    return n;
  });
  if (found.length) return Math.max(1, Math.ceil(Math.max(...found)));
  const n = parseAmount(text);
  return n === null ? null : Math.round(n);
}

// inteiro sempre: "18.5" num navegador em pt-BR pode virar 185 no campo da plataforma
const round = (n: number) => Math.max(1, n >= 1000 ? Math.round(n / 50) * 50 : n >= 100 ? Math.round(n / 5) * 5 : Math.round(n));

/**
 * Encaixa a sugestão do modelo no orçamento do job. Sem faixa publicada, fica a sugestão (moeda dela).
 * Sem sugestão válida, usa o ponto médio da faixa (conta nova: nem o piso, que parece desespero, nem o teto).
 */
export function fitBid(suggested: { amount?: number | null; text?: string | null; days?: number | null; timeline?: string | null }, budgetText?: string | null): Bid | null {
  const budget = parseBudget(budgetText);
  const amount = suggested.amount && suggested.amount > 0 ? suggested.amount : parseAmount(suggested.text);
  const days = suggested.days && suggested.days > 0 ? Math.round(suggested.days) : parseDays(suggested.timeline);
  const textCurrency = currencyOf(suggested.text);
  if (!budget) {
    if (amount === null) return null;
    return { amount: round(amount), currency: textCurrency ?? 'BRL', hourly: /\/\s*h|hora|hour/i.test(suggested.text ?? ''), days };
  }
  const notes: string[] = [];
  let value = amount;
  if (value === null || (textCurrency && textCurrency !== budget.currency)) {
    // moeda trocada pelo modelo (ex.: US$ num job em INR): não dá para converter com segurança, vai para a faixa
    if (value !== null) notes.push(`a sugestão estava em ${textCurrency}, o projeto é em ${budget.currency}`);
    value = budget.min !== null && budget.max !== null ? (budget.min + budget.max) / 2 : budget.min ?? budget.max!;
  }
  if (budget.min !== null && value < budget.min) {
    notes.push(`abaixo do mínimo de ${budget.currency} ${budget.min}`);
    value = budget.min;
  }
  if (budget.max !== null && value > budget.max) {
    notes.push(`acima do teto de ${budget.currency} ${budget.max}`);
    value = budget.max;
  }
  return {
    amount: round(value), currency: budget.currency, hourly: budget.hourly, days,
    adjusted: notes.length ? `Lance ajustado pelo código: ${notes.join('; ')}` : undefined,
  };
}

/** Texto de exibição sem ambiguidade: só dígitos e ponto decimal ("INR 25000", "USD 18/h"). */
export const formatBid = (b: Pick<Bid, 'amount' | 'currency' | 'hourly'>) => `${b.currency} ${b.amount}${b.hourly ? '/h' : ''}`;
