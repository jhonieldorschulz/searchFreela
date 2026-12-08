import { fitBid, formatBid, parseAmount, parseBudget, parseDays } from '../src/agents/budget';

describe('lance (bid) aceito pela plataforma', () => {
  it('lê números em qualquer convenção de separador', () => {
    expect(parseAmount('INR 25,000')).toBe(25000);
    expect(parseAmount('R$ 25.000')).toBe(25000);
    expect(parseAmount('R$ 2.500,50')).toBe(2500.5);
    expect(parseAmount('USD 1,500.75')).toBe(1500.75);
    expect(parseAmount('12 500 INR')).toBe(12500);
    expect(parseAmount('US$ 18.5/h')).toBe(18.5);
    expect(parseAmount('1,5k')).toBe(1500);
    expect(parseAmount('a combinar')).toBeNull();
  });

  it('lê as faixas que as plataformas publicam', () => {
    expect(parseBudget('INR 12500 - 37500')).toEqual({ currency: 'INR', min: 12500, max: 37500, hourly: false });
    expect(parseBudget('USD 15 - 25/h')).toEqual({ currency: 'USD', min: 15, max: 25, hourly: true });
    expect(parseBudget('USD 50 - ?/h')).toEqual({ currency: 'USD', min: 50, max: null, hourly: true });
    expect(parseBudget('R$ 1.000 a 3.000')).toEqual({ currency: 'BRL', min: 1000, max: 3000, hourly: false });
    expect(parseBudget('Aberto')).toBeNull();
  });

  it('prazo em dias corridos', () => {
    expect(parseDays('10 dias úteis')).toBe(10);
    expect(parseDays('2 semanas')).toBe(14);
    expect(parseDays('1 month')).toBe(30);
    expect(parseDays('24h first pass, 3 days final')).toBe(3);
    expect(parseDays('48 horas')).toBe(2);
    expect(parseDays('7')).toBe(7);
    expect(parseDays('sem prazo')).toBeNull();
  });

  it('caso real: "INR 25,000" num job INR 12500-37500 vira 25000, não 25,00', () => {
    const b = fitBid({ amount: null, text: 'INR 25,000', timeline: '10 dias úteis' }, 'INR 12500 - 37500')!;
    expect(b).toMatchObject({ amount: 25000, currency: 'INR', hourly: false, days: 10 });
    expect(b.adjusted).toBeUndefined();
    expect(formatBid(b)).toBe('INR 25000');
  });

  it('encaixa na faixa do cliente e explica o ajuste', () => {
    expect(fitBid({ amount: 25 }, 'INR 12500 - 37500')).toMatchObject({ amount: 12500, adjusted: expect.stringContaining('mínimo') });
    expect(fitBid({ amount: 90000 }, 'INR 12500 - 37500')).toMatchObject({ amount: 37500, adjusted: expect.stringContaining('teto') });
  });

  it('moeda trocada pelo modelo cai no meio da faixa, sem conversão inventada', () => {
    const b = fitBid({ text: 'US$ 300' }, 'INR 12500 - 37500')!;
    expect(b).toMatchObject({ amount: 25000, currency: 'INR' });
    expect(b.adjusted).toContain('USD');
  });

  it('valor por hora sai inteiro (decimal vira outro número em navegador pt-BR)', () => {
    expect(fitBid({ amount: 18.5 }, 'USD 15 - 25/h')).toMatchObject({ amount: 19, hourly: true });
    expect(formatBid(fitBid({ amount: 18.5 }, 'USD 15 - 25/h')!)).toBe('USD 19/h');
  });

  it('sem orçamento publicado, fica a sugestão do modelo', () => {
    expect(fitBid({ text: 'R$ 3.000', timeline: '2 semanas' }, null)).toMatchObject({ amount: 3000, currency: 'BRL', days: 14 });
    expect(fitBid({ text: 'a combinar' }, null)).toBeNull();
  });
});
