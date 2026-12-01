/**
 * Funções puras de parsing (testáveis com fixtures).
 * Cada uma recebe o conteúdo bruto (HTML/JSON/XML) e devolve RawItem[].
 */
import * as cheerio from 'cheerio';
import { XMLParser } from 'fast-xml-parser';
import { RawItem } from '../common/types';
import { absUrl, stripHtml } from './http';

const decode = (s: string) => cheerio.load(`<i>${s}</i>`)('i').text();

// ---------- Freela ----------

export function parseWorkana(html: string): RawItem[] {
  const m = html.match(/results-initials='([^']*)'/);
  if (!m) return [];
  const json = JSON.parse(decode(m[1]));
  return (json.results ?? []).map((r: any): RawItem => {
    const title = cheerio.load(r.title ?? '').text().trim() || r.slug;
    return {
      externalId: r.slug,
      title,
      url: `https://www.workana.com/job/${r.slug}`,
      description: stripHtml(r.description),
      company: r.authorName,
      budget: r.budget || undefined,
      location: cheerio.load(r.country ?? '')('img').attr('title') || undefined,
      contract: r.isHourly ? 'Por hora' : 'Preço fixo',
      tags: (r.skills ?? []).map((s: any) => s.anchorText),
      publishedAt: relativePtToIso(r.postedDate),
    };
  });
}

export function parse99Freelas(html: string): RawItem[] {
  const $ = cheerio.load(html);
  return $('li.result-item')
    .toArray()
    .map((el): RawItem => {
      const li = $(el);
      const a = li.find('h1.title a').first();
      const info = li.find('p.information').text().replace(/\s+/g, ' ').trim();
      const pub = li.find('b.datetime').attr('cp-datetime');
      const end = li.find('b.datetime-restante').attr('cp-datetime');
      const desc = li.find('.description').attr('data-content') ?? li.find('.description').text();
      return {
        externalId: li.attr('data-id') ?? a.attr('href') ?? '',
        title: a.text().trim() || li.attr('data-nome') || '',
        url: absUrl((a.attr('href') ?? '').replace(/\?.*$/, ''), 'https://www.99freelas.com.br'),
        description: stripHtml(decode(desc ?? '')),
        tags: info.split('|')[0] ? [info.split('|')[0].trim()] : [],
        contract: info.match(/(Iniciante|Intermediário|Especialista)/)?.[1],
        publishedAt: pub ? new Date(Number(pub)).toISOString() : undefined,
        deadline: end ? new Date(Number(end)).toISOString() : undefined,
      };
    })
    .filter((i) => i.title);
}

export function parseFreelancerCom(json: any): RawItem[] {
  return (json?.result?.projects ?? []).map((p: any): RawItem => ({
    externalId: String(p.id),
    title: p.title,
    url: `https://www.freelancer.com/projects/${p.seo_url}`,
    description: stripHtml(p.preview_description ?? p.description),
    budget: p.budget
      ? `${p.currency?.code ?? ''} ${p.budget.minimum ?? '?'} - ${p.budget.maximum ?? '?'}${p.type === 'hourly' ? '/h' : ''}`.trim()
      : undefined,
    contract: p.type === 'hourly' ? 'Por hora' : 'Preço fixo',
    tags: (p.jobs ?? []).map((j: any) => j.name),
    publishedAt: p.time_submitted ? new Date(p.time_submitted * 1000).toISOString() : undefined,
    bids: typeof p.bid_stats?.bid_count === 'number' ? p.bid_stats.bid_count : undefined,
  }));
}

// ---------- Vagas ----------

export function parseGeekHunter(html: string): RawItem[] {
  const $ = cheerio.load(html);
  const out: RawItem[] = [];
  $('script[type="application/ld+json"]').each((_, s) => {
    try {
      const data = JSON.parse($(s).text());
      const lists = Array.isArray(data) ? data : [data];
      for (const d of lists) {
        if (d['@type'] !== 'ItemList') continue;
        for (const li of d.itemListElement ?? []) {
          const url: string = li.url ?? li.item?.url;
          if (!url) continue;
          const company = url.match(/\/pt\/([^/]+)\/jobs\//)?.[1]?.replace(/-\d+$/, '').replace(/-/g, ' ');
          out.push({ externalId: url, title: li.name ?? li.item?.name ?? url, url, company });
        }
      }
    } catch {
      /* ignora blocos inválidos */
    }
  });
  return out;
}

export function parseProgramathor(html: string): RawItem[] {
  const $ = cheerio.load(html);
  return $('.cell-list')
    .toArray()
    .map((el): RawItem | null => {
      const c = $(el);
      const href = c.find('a').first().attr('href');
      const title = c.find('h3').first().text().trim();
      if (!href || !title) return null;
      const byIcon = (icon: string) => c.find(`i.${icon}`).parent().text().trim() || undefined;
      return {
        externalId: href,
        title,
        url: absUrl(href, 'https://programathor.com.br'),
        company: byIcon('fa-briefcase'),
        location: byIcon('fa-map-marker-alt'),
        contract: byIcon('fa-file-alt'),
        description: [byIcon('fa-chart-bar'), byIcon('fa-building'), byIcon('fa-money-bill-alt')].filter(Boolean).join(' · '),
        budget: byIcon('fa-money-bill-alt'),
        tags: c.find('.tag-list').toArray().map((t) => $(t).text().trim()),
      };
    })
    .filter((x): x is RawItem => !!x);
}

const GUPY_TYPES: Record<string, string> = {
  vacancy_legal_entity: 'PJ',
  vacancy_type_effective: 'CLT',
  vacancy_type_associate: 'Associado',
  vacancy_type_autonomous: 'Autônomo',
  vacancy_type_freelancer: 'Freelancer',
  vacancy_type_internship: 'Estágio',
  vacancy_type_temporary: 'Temporário',
  vacancy_type_talent_pool: 'Banco de talentos',
};

export function parseGupy(json: any): RawItem[] {
  return (json?.data ?? []).map((j: any): RawItem => ({
    externalId: String(j.id),
    title: j.name?.trim(),
    url: j.jobUrl,
    company: j.careerPageName,
    description: stripHtml(j.description),
    location: j.workplaceType === 'remote' ? 'Remoto' : [j.city, j.state].filter(Boolean).join(' - '),
    contract: GUPY_TYPES[j.type] ?? j.type,
    publishedAt: j.publishedDate,
    deadline: j.applicationDeadline ?? undefined,
  }));
}

export function parseRemotive(json: any): RawItem[] {
  return (json?.jobs ?? []).map((j: any): RawItem => ({
    externalId: String(j.id),
    title: j.title,
    url: j.url,
    company: j.company_name?.trim(),
    description: stripHtml(j.description),
    budget: j.salary || undefined,
    location: j.candidate_required_location,
    contract: j.job_type?.replace('_', ' '),
    tags: j.tags ?? [],
    publishedAt: j.publication_date ? new Date(j.publication_date + 'Z').toISOString() : undefined,
  }));
}

export function parseRemoteOk(json: any[]): RawItem[] {
  return (json ?? [])
    .filter((j) => j && j.id && j.position)
    .map((j): RawItem => ({
      externalId: String(j.id),
      title: j.position,
      url: j.url ?? `https://remoteok.com/remote-jobs/${j.slug ?? j.id}`,
      company: j.company,
      description: stripHtml(j.description),
      budget: j.salary_min ? `USD ${j.salary_min} - ${j.salary_max || '?'}/ano` : undefined,
      location: j.location || 'Worldwide',
      tags: j.tags ?? [],
      publishedAt: j.date,
    }));
}

export function parseWwrRss(xml: string): RawItem[] {
  const parser = new XMLParser({ ignoreAttributes: true });
  const doc = parser.parse(xml);
  const items = doc?.rss?.channel?.item ?? [];
  return (Array.isArray(items) ? items : [items]).map((it: any): RawItem => {
    const [company, ...rest] = String(it.title ?? '').split(':');
    return {
      externalId: String(it.guid ?? it.link),
      title: rest.length ? rest.join(':').trim() : String(it.title),
      url: String(it.link),
      company: rest.length ? company.trim() : undefined,
      description: stripHtml(String(it.description ?? '')),
      location: it.region,
      contract: it.type,
      tags: it.category ? [String(it.category)] : [],
      publishedAt: it.pubDate ? new Date(it.pubDate).toISOString() : undefined,
    };
  });
}

export function parseHimalayas(json: any): RawItem[] {
  return (json?.jobs ?? []).map((j: any): RawItem => ({
    externalId: j.guid ?? j.applicationLink,
    title: j.title,
    url: j.applicationLink ?? j.guid,
    company: j.companyName,
    description: stripHtml(j.excerpt ?? j.description),
    budget: j.minSalary ? `${j.currency ?? 'USD'} ${j.minSalary} - ${j.maxSalary ?? '?'} (${j.salaryPeriod ?? ''})` : undefined,
    location: (j.locationRestrictions ?? []).join(', ') || 'Worldwide',
    contract: j.employmentType,
    tags: [...(j.seniority ?? []), ...(j.categories ?? []).slice(0, 4)],
    publishedAt: j.pubDate ? new Date(j.pubDate * 1000).toISOString() : undefined,
    deadline: j.expiryDate ? new Date(j.expiryDate * 1000).toISOString() : undefined,
  }));
}

// ---------- Editais ----------

export function parseFinep(json: any): RawItem[] {
  return (json?.items ?? [])
    .filter((c: any) => c?.situacao?.key === 'aberta')
    .map((c: any): RawItem => ({
      externalId: String(c.id),
      title: c.titulo,
      url: `https://www.finep.gov.br/oportunidades?chamada=${c.id}`,
      company: 'Finep',
      description: stripHtml(c.descricao ?? c.descricaoRawText, 1500),
      budget: c.tipoDeOportunidade?.name,
      location: c.regiao?.name,
      contract: [c.contrapartida?.name && `Contrapartida: ${c.contrapartida.name}`].filter(Boolean).join(''),
      tags: [c.temaPrincipal?.name, ...(c.publicoAlvo ?? []).map((p: any) => p.name)].filter(Boolean),
      publishedAt: c.dataDePublicacao,
      deadline: c.prazoProposto ?? c.vigenciaFim,
    }));
}

export function parseCnpq(html: string): RawItem[] {
  const $ = cheerio.load(html);
  return $('h2.headline a')
    .toArray()
    .map((a): RawItem => {
      const href = $(a).attr('href') ?? '';
      const item = $(a).closest('.item');
      return {
        externalId: href,
        title: $(a).text().trim(),
        url: absUrl(href, 'https://www.gov.br'),
        company: 'CNPq',
        description: item.find('.description, p').first().text().replace(/\s+/g, ' ').trim() || undefined,
      };
    })
    .filter((i) => i.title);
}

export function parseCemig(html: string, minYear = new Date().getFullYear() - 1): RawItem[] {
  const $ = cheerio.load(html);
  const seen = new Set<string>();
  const out: RawItem[] = [];
  $('article.item-chamada-publica').each((_, el) => {
    const art = $(el);
    const a = art.closest('a');
    const href = a.attr('href');
    if (!href || seen.has(href)) return;
    seen.add(href);
    const year = Number(art.find('.ano').text().trim());
    if (year && year < minYear) return;
    out.push({
      externalId: href,
      title: art.find('.card-title').text().replace(/\s+/g, ' ').trim(),
      url: absUrl(href, 'https://www.cemig.com.br'),
      company: 'CEMIG',
      tags: art.find('.categoria').toArray().map((c) => $(c).text().trim()),
      publishedAt: year ? `${year}-01-01T00:00:00.000Z` : undefined,
    });
  });
  return out;
}

export function parseFundacaoAraucaria(html: string): RawItem[] {
  const $ = cheerio.load(html);
  const out: RawItem[] = [];
  const seen = new Set<string>();
  $('a').each((_, a) => {
    const text = $(a).text().replace(/\s+/g, ' ').trim();
    const m = text.match(/^(CP|Chamada)\s*[\d/]+.*:\s*Edital$/i);
    if (!m) return;
    const href = $(a).attr('href') ?? '';
    if (seen.has(href)) return;
    seen.add(href);
    // título: cabeçalho mais próximo antes do link
    let title = '';
    let node = $(a).closest('p, div, li');
    for (let i = 0; i < 8 && node.length && !title; i++) {
      const h = node.prevAll('h1, h2, h3, h4, strong').first();
      if (h.length) title = h.text().replace(/\s+/g, ' ').trim();
      node = node.parent();
    }
    const cp = text.replace(/:\s*Edital$/i, '');
    out.push({
      externalId: href,
      title: title ? `${cp} — ${title}` : cp,
      url: absUrl(href, 'https://www.fappr.pr.gov.br'),
      company: 'Fundação Araucária',
    });
  });
  return out;
}

/** Coletor genérico: lista de links de uma página, filtrados por regex. */
export function parseLinks(html: string, baseUrl: string, selector: string, include?: string, org?: string): RawItem[] {
  const $ = cheerio.load(html);
  const re = include ? new RegExp(include, 'i') : null;
  const seen = new Set<string>();
  return $(selector)
    .toArray()
    .map((a): RawItem | null => {
      const href = $(a).attr('href');
      const title = $(a).text().replace(/\s+/g, ' ').trim();
      if (!href || !title || title.length < 8) return null;
      if (re && !re.test(title)) return null;
      const url = absUrl(href, baseUrl);
      if (seen.has(url)) return null;
      seen.add(url);
      return { externalId: url, title, url, company: org };
    })
    .filter((x): x is RawItem => !!x);
}

// ---------- utilitários ----------

/** Converte "há 2 dias", "Há quase uma hora", "ontem" em data ISO aproximada. */
export function relativePtToIso(s: string | undefined, now = new Date()): string | undefined {
  if (!s) return undefined;
  const t = s.toLowerCase();
  const n = Number(t.match(/(\d+)/)?.[1] ?? (/\buma?\b/.test(t) ? 1 : NaN));
  const d = new Date(now);
  if (/minuto/.test(t)) d.setMinutes(d.getMinutes() - (n || 1));
  else if (/hora/.test(t)) d.setHours(d.getHours() - (n || 1));
  else if (/ontem/.test(t)) d.setDate(d.getDate() - 1);
  else if (/dia/.test(t)) d.setDate(d.getDate() - (n || 1));
  else if (/semana/.test(t)) d.setDate(d.getDate() - 7 * (n || 1));
  else if (/\bm[eê]s(es)?\b/.test(t)) d.setMonth(d.getMonth() - (n || 1));
  else return undefined;
  return d.toISOString();
}
