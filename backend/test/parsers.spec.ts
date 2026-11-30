import * as fs from 'node:fs';
import * as path from 'node:path';
import * as P from '../src/collectors/parsers';

const fx = (f: string) => fs.readFileSync(path.join(__dirname, 'fixtures', f), 'utf-8');

describe('parsers', () => {
  it('Workana: lê o JSON embutido', () => {
    const items = P.parseWorkana(fx('workana.html'));
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      externalId: 'desenvolvimento-de-chatbot-com-ia',
      title: 'Desenvolvimento de Chatbot com IA para WhatsApp',
      url: 'https://www.workana.com/job/desenvolvimento-de-chatbot-com-ia',
      budget: 'USD 250 - 500',
      location: 'Brasil',
      contract: 'Preço fixo',
    });
    expect(items[0].tags).toContain('Python');
    expect(items[0].description).toContain('chatbot');
    expect(items[0].publishedAt).toBeDefined();
  });

  it('99Freelas', () => {
    const [i] = P.parse99Freelas(fx('99freelas.html'));
    expect(i).toMatchObject({
      externalId: '801761',
      title: 'Integração ERP com Vtex',
      url: 'https://www.99freelas.com.br/project/integracao-erp-com-vtex-801761',
      contract: 'Intermediário',
    });
    expect(i.description).toContain('Java ou Kotlin');
    expect(i.deadline).toBe(new Date(1797207493000).toISOString());
  });

  it('GeekHunter (JSON-LD)', () => {
    const items = P.parseGeekHunter(fx('geekhunter.html'));
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ title: 'Desenvolvedor Java Sênior - Remoto', company: 'saphira tech' });
  });

  it('Programathor', () => {
    const [i] = P.parseProgramathor(fx('programathor.html'));
    expect(i).toMatchObject({
      title: 'Desenvolvedor(a) Mobile Flutter - Sênior',
      company: 'Ubuntu Future Labs',
      location: 'Remoto',
      contract: 'PJ',
      url: 'https://programathor.com.br/jobs/33724-desenvolvedor-a-mobile-flutter-senior',
    });
    expect(i.tags).toEqual(['Flutter', 'Kotlin']);
  });

  it('Gupy (API)', () => {
    const [i] = P.parseGupy({
      data: [{ id: 1, name: 'Dev Java ', jobUrl: 'https://x.gupy.io/job/1', careerPageName: 'Aliare', type: 'vacancy_legal_entity',
        workplaceType: 'remote', publishedDate: '2026-11-27T20:36:39.071Z', description: 'Nós da&nbsp;Aliare' }],
    });
    expect(i).toMatchObject({ title: 'Dev Java', contract: 'PJ', location: 'Remoto', company: 'Aliare' });
  });

  it('Remotive, RemoteOK, Himalayas', () => {
    expect(P.parseRemotive({ jobs: [{ id: 2, title: 'Backend', url: 'u', company_name: 'C ', publication_date: '2026-11-25T11:26:35', tags: ['api'] }] })[0])
      .toMatchObject({ externalId: '2', company: 'C', publishedAt: '2026-11-25T11:26:35.000Z' });
    expect(P.parseRemoteOk([{ legal: 'x' }, { id: '9', position: 'Python Dev', company: 'Z', salary_min: 1000 }])).toHaveLength(1);
    expect(P.parseHimalayas({ jobs: [{ guid: 'g', title: 'T', applicationLink: 'a', pubDate: 1796031034, locationRestrictions: ['Brazil'] }] })[0])
      .toMatchObject({ location: 'Brazil', url: 'a' });
  });

  it('We Work Remotely (RSS)', () => {
    const xml = `<?xml version="1.0"?><rss><channel><item><title>Acme: Senior Node Engineer</title><region>Anywhere</region>
      <link>https://weworkremotely.com/remote-jobs/acme-node</link><guid>https://weworkremotely.com/remote-jobs/acme-node</guid>
      <pubDate>Mon, 30 Nov 2026 10:00:00 +0000</pubDate><description>&lt;p&gt;Node e NestJS&lt;/p&gt;</description></item></channel></rss>`;
    const [i] = P.parseWwrRss(xml);
    expect(i).toMatchObject({ company: 'Acme', title: 'Senior Node Engineer', location: 'Anywhere' });
    expect(i.description).toContain('NestJS');
  });

  it('Finep: só chamadas abertas', () => {
    const items = P.parseFinep({
      items: [
        { id: 1, titulo: 'Aberta', situacao: { key: 'aberta' }, prazoProposto: '2027-03-04T18:00:00.000Z', temaPrincipal: { name: 'Energia' }, publicoAlvo: [{ name: 'Empresa' }] },
        { id: 2, titulo: 'Fechada', situacao: { key: 'encerrada' } },
      ],
    });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ title: 'Aberta', deadline: '2027-03-04T18:00:00.000Z', tags: ['Energia', 'Empresa'] });
  });

  it('CNPq, CEMIG, Fundação Araucária', () => {
    expect(P.parseCnpq(fx('cnpq.html'))[0].title).toContain('InspirAÇÃO');
    const cemig = P.parseCemig(fx('cemig.html'), 2025);
    expect(cemig).toHaveLength(1);
    expect(cemig[0]).toMatchObject({ title: 'Chamada Pública – Programa de Eficiência Energética 2026', tags: ['Eficiência Energética'] });
    const [fa] = P.parseFundacaoAraucaria(fx('fappr.html'));
    expect(fa.title).toBe('CP 20/2026 — Programa Nexus de Inovação Aberta');
    expect(fa.url).toBe('https://www.fappr.pr.gov.br/sites/fundacao-araucaria/files/documento/2026-10/cp_20-2026.pdf');
  });

  it('links genéricos com filtro', () => {
    const html = '<a href="/a">Edital de inovação 2026</a><a href="/b">Contato da equipe</a><a href="/a">Edital de inovação 2026</a>';
    expect(P.parseLinks(html, 'https://x.org/', 'a', 'edital')).toEqual([
      { externalId: 'https://x.org/a', title: 'Edital de inovação 2026', url: 'https://x.org/a', company: undefined },
    ]);
  });

  it('datas relativas em português', () => {
    const now = new Date('2026-11-30T12:00:00Z');
    expect(P.relativePtToIso('há 2 dias', now)).toBe('2026-11-28T12:00:00.000Z');
    expect(P.relativePtToIso('Há quase uma hora', now)).toBe('2026-11-30T11:00:00.000Z');
    expect(P.relativePtToIso('agora mesmo', now)).toBeUndefined();
  });
});
