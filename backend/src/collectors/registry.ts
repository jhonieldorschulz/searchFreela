import { readConfig } from '../common/config';
import { ItemKind, RawItem } from '../common/types';
import { Collector } from './collector';
import { getHtml, getJson, getText } from './http';
import * as P from './parsers';

interface SourceOverride {
  enabled?: boolean;
  queries?: string[];
  urls?: string[];
}

interface GenericSource {
  id: string;
  name: string;
  kind: ItemKind;
  url: string;
  selector: string;
  include?: string;
  org?: string;
  enabled?: boolean;
  note?: string;
}

interface SourcesConfig {
  overrides?: Record<string, SourceOverride>;
  generic?: GenericSource[];
}

const enc = encodeURIComponent;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Roda várias URLs em sequência (com pausa) e junta os resultados. */
async function many(urls: string[], fn: (u: string) => Promise<RawItem[]>): Promise<RawItem[]> {
  const all: RawItem[] = [];
  for (const u of urls) {
    all.push(...(await fn(u)));
    await sleep(1200);
  }
  return all;
}

const WORKANA_URLS = [
  'https://www.workana.com/jobs?category=it-programming&language=pt',
  'https://www.workana.com/jobs?category=it-programming&language=pt&page=2',
];

export function buildCollectors(): Collector[] {
  const cfg = readConfig<SourcesConfig>('sources.json', {});
  const o = (id: string): SourceOverride => cfg.overrides?.[id] ?? {};
  const q = (id: string, def: string[]) => o(id).queries ?? def;
  const u = (id: string, def: string[]) => o(id).urls ?? def;

  const list: Collector[] = [
    // ----- Freela -----
    {
      id: 'workana', name: 'Workana', kind: 'freela', homepage: 'https://www.workana.com/jobs',
      method: 'HTML (JSON embutido) · coleta assistida quando o Cloudflare bloqueia', enabled: true,
      collect: () => many(u('workana', WORKANA_URLS), async (url) => P.parseWorkana(await getHtml(url))),
      assisted: { hosts: ['www.workana.com', 'workana.com'], urls: u('workana', WORKANA_URLS), parse: P.parseWorkana },
    },
    {
      id: '99freelas', name: '99Freelas', kind: 'freela', homepage: 'https://www.99freelas.com.br/projects',
      method: 'HTML', enabled: true,
      collect: () => many(u('99freelas', [
        'https://www.99freelas.com.br/projects?categoria=web-mobile-e-software',
        'https://www.99freelas.com.br/projects?categoria=web-mobile-e-software&page=2',
      ]), async (url) => P.parse99Freelas(await getHtml(url))),
    },
    {
      id: 'freelancer', name: 'Freelancer.com', kind: 'freela', homepage: 'https://www.freelancer.com/jobs',
      method: 'API pública', enabled: true,
      collect: () => many(
        q('freelancer', ['angular', 'spring boot', 'python machine learning', 'web scraping', 'nestjs', 'gis']).map(
          (t) => `https://www.freelancer.com/api/projects/0.1/projects/active/?query=${enc(t)}&limit=20&job_details=true&sort_field=time_updated`,
        ),
        async (url) => P.parseFreelancerCom(await getJson(url)),
      ),
    },
    {
      id: 'upwork', name: 'Upwork', kind: 'freela', homepage: 'https://www.upwork.com/nx/find-work/',
      method: '—', enabled: false,
      disabledReason: 'Exige login e bloqueia robôs (Cloudflare); scraping viola os termos. Use os alertas por e-mail do Upwork.',
      collect: async () => [],
    },
    // ----- Vagas remotas / PJ -----
    {
      id: 'geekhunter', name: 'GeekHunter', kind: 'vaga', homepage: 'https://www.geekhunter.com/pt/vagas',
      method: 'HTML (JSON-LD)', enabled: true,
      collect: () => many(
        q('geekhunter', ['', 'java', 'python', 'angular', 'node']).map(
          (t) => `https://www.geekhunter.com/pt/vagas?workModality=remote${t ? `&searchTerm=${enc(t)}` : ''}`,
        ),
        async (url) => P.parseGeekHunter(await getHtml(url)),
      ),
    },
    {
      id: 'programathor', name: 'Programathor', kind: 'vaga', homepage: 'https://programathor.com.br/jobs-city/remoto',
      method: 'HTML', enabled: true,
      collect: () => many(u('programathor', [
        'https://programathor.com.br/jobs-city/remoto',
        'https://programathor.com.br/jobs-city/remoto?page=2',
      ]), async (url) => P.parseProgramathor(await getHtml(url))),
    },
    {
      id: 'gupy', name: 'Gupy', kind: 'vaga', homepage: 'https://portal.gupy.io/',
      method: 'API do portal', enabled: true,
      collect: () => many(
        q('gupy', ['desenvolvedor', 'java', 'python', 'angular', 'dados', 'inteligência artificial', 'integração']).map(
          (t) => `https://portal.gupy.io/api/job-search/jobs?jobName=${enc(t)}&limit=20&offset=0&workplaceType=remote`,
        ),
        async (url) => P.parseGupy(await getJson(url)),
      ),
    },
    {
      id: 'remotive', name: 'Remotive', kind: 'vaga', homepage: 'https://remotive.com/remote-jobs/software-dev',
      method: 'API pública', enabled: true,
      collect: async () => P.parseRemotive(await getJson('https://remotive.com/api/remote-jobs?category=software-dev&limit=60')),
    },
    {
      id: 'remoteok', name: 'RemoteOK', kind: 'vaga', homepage: 'https://remoteok.com/',
      method: 'API pública', enabled: true,
      collect: async () => P.parseRemoteOk(await getJson('https://remoteok.com/api')),
    },
    {
      id: 'weworkremotely', name: 'We Work Remotely', kind: 'vaga', homepage: 'https://weworkremotely.com/',
      method: 'RSS', enabled: true,
      collect: () => many(u('weworkremotely', [
        'https://weworkremotely.com/categories/remote-back-end-programming-jobs.rss',
        'https://weworkremotely.com/categories/remote-full-stack-programming-jobs.rss',
      ]), async (url) => P.parseWwrRss(await getText(url))),
    },
    {
      id: 'himalayas', name: 'Himalayas', kind: 'vaga', homepage: 'https://himalayas.app/jobs',
      method: 'API pública', enabled: true,
      collect: async () => P.parseHimalayas(await getJson('https://himalayas.app/jobs/api?limit=100')),
    },
    // ----- Editais -----
    {
      id: 'finep', name: 'Finep', kind: 'edital', homepage: 'https://www.finep.gov.br/oportunidades',
      method: 'API JSON', enabled: true,
      collect: async () =>
        P.parseFinep(await getJson('https://www.finep.gov.br/o/c/chamadapublicas?sort=dataDePublicacao:desc&page=1&pageSize=200')),
    },
    {
      id: 'cnpq', name: 'CNPq', kind: 'edital', homepage: 'https://www.gov.br/cnpq/pt-br/chamadas/abertas-para-submissao',
      method: 'HTML', enabled: true,
      collect: async () => P.parseCnpq(await getHtml('https://www.gov.br/cnpq/pt-br/chamadas/abertas-para-submissao')),
    },
    {
      id: 'cemig', name: 'CEMIG', kind: 'edital', homepage: 'https://www.cemig.com.br/chamada-publica/',
      method: 'HTML', enabled: true,
      collect: async () => P.parseCemig(await getHtml('https://www.cemig.com.br/chamada-publica/')),
    },
    {
      id: 'fappr', name: 'Fundação Araucária', kind: 'edital', homepage: 'https://www.fappr.pr.gov.br/Programas-Abertos',
      method: 'HTML', enabled: true,
      collect: async () => P.parseFundacaoAraucaria(await getHtml('https://www.fappr.pr.gov.br/Programas-Abertos')),
    },
  ];

  for (const g of cfg.generic ?? []) {
    list.push({
      id: g.id, name: g.name, kind: g.kind, homepage: g.url, method: `HTML genérico (${g.selector})`,
      enabled: g.enabled !== false, disabledReason: g.note,
      collect: async () => P.parseLinks(await getHtml(g.url), g.url, g.selector, g.include, g.org ?? g.name),
    });
  }

  return list.map((c) => {
    const ov = o(c.id);
    return ov.enabled === undefined ? c : { ...c, enabled: ov.enabled };
  });
}
