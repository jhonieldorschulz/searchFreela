# Catálogo de fontes (levantado em 30/11/2026)

Cada fonte foi verificada no navegador nesta data. "Método" é como o coletor busca os dados.

| Fonte | Tipo | Método | Situação | Observações |
|---|---|---|---|---|
| Workana | freela | HTML (JSON embutido no atributo `results-initials`) | ativa | `/jobs?category=it-programming&language=pt` |
| 99Freelas | freela | HTML (`li.result-item`) | ativa | `/projects?categoria=web-mobile-e-software` |
| Freelancer.com | freela | API pública `api/projects/0.1/projects/active` | ativa | busca por palavra-chave |
| Upwork | freela | — | desativada | Exige login e tem proteção anti-robô (Cloudflare). Scraping viola os termos. Use os alertas por e-mail do próprio Upwork. |
| GeekHunter | vaga | HTML (JSON-LD `ItemList`) | ativa | `/pt/vagas?workModality=remote` — lista sem login |
| Programathor | vaga | HTML (`.cell-list`) | ativa | `/jobs?remoto=true` — mostra o regime (PJ/CLT) |
| Gupy | vaga | API do portal `portal.gupy.io/api/job-search/jobs` | ativa | filtro `workplaceType=remote` |
| Remotive | vaga | API pública `remotive.com/api/remote-jobs` | ativa | internacional |
| RemoteOK | vaga | API pública `remoteok.com/api` | ativa | internacional |
| We Work Remotely | vaga | RSS | ativa | internacional |
| Himalayas | vaga | API pública `himalayas.app/jobs/api` | ativa | internacional |
| Finep | edital | API JSON `finep.gov.br/o/c/chamadapublicas` | ativa | filtra situação "aberta" |
| CNPq | edital | HTML (`h2.headline a`) | ativa | `/chamadas/abertas-para-submissao` |
| CEMIG | edital | HTML (`article.item-chamada-publica`) | ativa | `/chamada-publica/` (inclui P&D, eficiência energética, patrocínios) |
| Fundação Araucária (PR) | edital | HTML (links "Edital" em `/Programas-Abertos`) | ativa | |
| EMBRAPII, SEBRAE, BNDES, FPTI/Itaipu | edital | HTML genérico (lista de links) | ativa, a calibrar | seletores configuráveis em `config/sources.json` |

## Regras de boa convivência
- Intervalo padrão entre coletas: 3 horas por fonte (configurável).
- User-Agent identificado, timeout de 20 s, sem paralelismo agressivo.
- Nada de login automatizado nem contorno de CAPTCHA.
