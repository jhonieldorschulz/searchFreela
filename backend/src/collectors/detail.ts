import * as cheerio from 'cheerio';
import { getHtml } from './http';

/** Texto legível da página de um job (sem scripts, menus e rodapés), limitado para caber no prompt. */
export function extractPageText(html: string, max = 9000): string {
  const $ = cheerio.load(html);
  $('script, style, noscript, svg, nav, footer, header, iframe, form').remove();
  const root = $('main').length ? $('main') : $('body');
  const text = root
    .text()
    .replace(/[ \t ]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
  return text.length > max ? text.slice(0, max) + '…' : text;
}

/** Nº de propostas/lances concorrentes, quando a página informa (Workana, 99Freelas, Freelancer, Upwork). */
export function extractBids(text: string): number | null {
  const patterns = [
    /propostas?(?:\s+recebidas)?\s*[:\-]?\s*(\d{1,4})/i,
    /propuestas?\s*[:\-]?\s*(\d{1,4})/i,
    /(\d{1,4})\s+propostas?/i,
    /(\d{1,4})\s+freelancers?\s+(?:are\s+)?bidding/i,
    /bids?\s*[:\-]?\s*(\d{1,4})/i,
    /proposals?\s*[:\-]?\s*(?:less than\s*)?(\d{1,4})/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m) return Number(m[1]);
  }
  return null;
}

export async function fetchJobPage(url: string): Promise<{ text: string; bids: number | null; title?: string }> {
  const html = await getHtml(url);
  const text = extractPageText(html);
  const title = cheerio.load(html)('title').first().text().trim() || undefined;
  return { text, bids: extractBids(text), title };
}
