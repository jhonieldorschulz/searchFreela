import { Controller, Get, Header, Query } from '@nestjs/common';
import { WorkRepo } from '../db/work.repo';
import { ProfileService } from '../scoring/profile.service';

const esc = (s?: string) =>
  (s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Portfólio público gerado do Arsenal: um HTML único, sem dependências, para publicar
 * (GitHub Pages, Netlify, etc.) e citar nas propostas e no perfil das plataformas.
 */
@Controller('api')
export class PortfolioController {
  constructor(
    private readonly repo: WorkRepo,
    private readonly profiles: ProfileService,
  ) {}

  @Get('portfolio.html')
  @Header('Content-Type', 'text/html; charset=utf-8')
  page(@Query('lang') lang?: string) {
    const en = lang === 'en';
    const p = this.profiles.get();
    const items = this.repo.listEvidence().filter((e) => e.public);
    const t = en
      ? { problem: 'Challenge', solution: 'What I built', result: 'Outcome', stack: 'Stack', cases: 'Selected work' }
      : { problem: 'Desafio', solution: 'O que construí', result: 'Resultado', stack: 'Tecnologias', cases: 'Trabalhos selecionados' };
    const cards = items
      .map((e) => {
        const body = en && e.summaryEn
          ? `<p>${esc(e.summaryEn)}</p>`
          : [
              e.problem && `<p><b>${t.problem}:</b> ${esc(e.problem)}</p>`,
              e.solution && `<p><b>${t.solution}:</b> ${esc(e.solution)}</p>`,
              e.result && `<p><b>${t.result}:</b> ${esc(e.result)}</p>`,
            ].filter(Boolean).join('');
        const links = e.links.map((l) => `<a href="${esc(l)}" target="_blank" rel="noopener">${esc(l.replace(/^https?:\/\//, ''))}</a>`).join(' · ');
        return `<article><h3>${esc(e.title)}</h3>${e.client ? `<div class="meta">${esc(e.client)}</div>` : ''}${body}
          ${e.stack.length ? `<div class="tags">${e.stack.map((s) => `<span>${esc(s)}</span>`).join('')}</div>` : ''}
          ${links ? `<div class="links">${links}</div>` : ''}</article>`;
      })
      .join('\n');
    const links = (p.links ?? []).map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)}</a>`).join(' · ');
    return `<!doctype html><html lang="${en ? 'en' : 'pt-BR'}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(p.nome)} · Portfolio</title>
<style>
:root{color-scheme:light dark;--bg:#fafaf9;--fg:#1c1917;--mut:#57534e;--line:#e7e5e4;--acc:#047857}
@media (prefers-color-scheme:dark){:root{--bg:#0e1013;--fg:#e8ebef;--mut:#8a94a3;--line:#2a3038;--acc:#34d399}}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.6 Inter,system-ui,sans-serif}
main{max-width:760px;margin:0 auto;padding:48px 20px}
h1{font-size:2rem;margin:0}h2{margin:48px 0 16px;font-size:1.1rem;text-transform:uppercase;letter-spacing:.08em;color:var(--mut)}
.lead{color:var(--mut);margin:8px 0 0}.pos{font-size:1.15rem;margin-top:16px}
article{border-top:1px solid var(--line);padding:20px 0}h3{margin:0 0 4px}.meta{color:var(--mut);font-size:.9rem}
.tags span{display:inline-block;border:1px solid var(--line);border-radius:6px;padding:0 6px;margin:4px 4px 0 0;font-size:.8rem;color:var(--mut)}
a{color:var(--acc)}.links{margin-top:8px;font-size:.9rem}
</style></head><body><main>
<h1>${esc(p.nome)}</h1><p class="lead">${esc((p as any).empresa ?? '')}</p>
${p.posicionamento ? `<p class="pos">${esc(p.posicionamento)}</p>` : ''}
<p>${esc(p.resumo)}</p>${links ? `<p>${links}</p>` : ''}
<h2>${t.cases}</h2>${cards}
</main></body></html>`;
  }
}
