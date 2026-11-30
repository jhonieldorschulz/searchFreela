const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 searchFreela/0.1';

export class HttpError extends Error {
  constructor(public status: number, url: string) {
    super(`HTTP ${status} em ${url}`);
  }
}

async function request(url: string, accept: string, timeoutMs = 20000): Promise<string> {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: accept, 'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8' },
    signal: AbortSignal.timeout(timeoutMs),
    redirect: 'follow',
  });
  if (!res.ok) throw new HttpError(res.status, url);
  return res.text();
}

export const getText = (url: string) => request(url, 'text/html,application/xhtml+xml,*/*;q=0.8');
export const getJson = async <T = any>(url: string): Promise<T> =>
  JSON.parse(await request(url, 'application/json,*/*;q=0.8')) as T;

/**
 * Busca HTML; se o site bloquear o fetch simples (403/429/503), tenta com o
 * Chromium do Playwright, quando ele estiver instalado (dependência opcional).
 */
export async function getHtml(url: string): Promise<string> {
  try {
    return await getText(url);
  } catch (e) {
    if (e instanceof HttpError && [403, 429, 503].includes(e.status)) {
      const viaBrowser = await getWithBrowser(url);
      if (viaBrowser) return viaBrowser;
    }
    throw e;
  }
}

async function getWithBrowser(url: string): Promise<string | null> {
  let pw: any;
  try {
    pw = require('playwright');
  } catch {
    return null;
  }
  const browser = await pw.chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ userAgent: UA, locale: 'pt-BR' });
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    return await page.content();
  } finally {
    await browser.close();
  }
}

export function stripHtml(html: string | undefined | null, max = 1200): string {
  if (!html) return '';
  const text = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
  return text.length > max ? text.slice(0, max) + '…' : text;
}

export function absUrl(href: string, base: string): string {
  try {
    return new URL(href, base).toString();
  } catch {
    return href;
  }
}
