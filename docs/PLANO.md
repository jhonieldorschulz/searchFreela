# searchFreela — Plano

Objetivo: plataforma com um agente que monitora (1) freelas compatíveis com as skills do Jhoni,
(2) vagas remotas com contrato PJ e (3) editais compatíveis com os projetos da Huppers
(ex.: MapSmartGrid, GB Tracker), avisando quando aparecer algo relevante.

Perfil base (do Lattes): Java/Kotlin/Spring Boot, Python, IA/Deep Learning, ciência de dados,
integrações ERP/e-commerce, GIS, Angular/Ionic, sistemas de potência / smart grids / biogás.

## Passo 1 — Fontes e perfil
- Catálogo de fontes com o método de coleta de cada uma (API, RSS ou scraping) e o risco de termos de uso.
  - Freela: Workana, 99Freelas, Upwork, Freelancer.com, Toptal (inscrição)
  - Vagas remotas/PJ: GeekHunter, Programathor, Remotive (API), RemoteOK (API), We Work Remotely (RSS), Himalayas, Gupy, Trampos
  - Editais: CEMIG (P&D ANEEL / chamadas), Finep, CNPq, Fundação Araucária (PR), FPTI/Itaipu, EMBRAPII, BNDES, SEBRAE
- Arquivo de perfil (skills, faixa de valor, palavras-chave) e ficha de cada projeto em andamento.

## Decisões (30/11/2026)
- Prioridade: painel de acompanhamento com cada serviço/vaga/edital, o site de origem, o link e as informações.
- Fontes: todas as listadas acima.
- Uso pessoal (só o Jhoni), sem login multiusuário por enquanto.
- Stack: Angular no front (mesmo padrão do gb-tracker: Angular 21, Tailwind, Jest, Cypress) e NestJS no backend, com Playwright para scraping.

## Passo 2 — Primeira versão do painel (fatia completa)
- Backend NestJS: coletores das primeiras fontes (Remotive/RemoteOK, Workana, CEMIG, Finep), banco, deduplicação e agendamento.
- Front Angular: lista com fonte, título, link, valor/prazo, data e status (novo / interessa / candidatado / descartado), com filtros.

## Passo 3 — Ampliar as fontes
- Adicionar as demais fontes de freela, vagas PJ e editais, uma a uma, com monitoramento de falhas por coletor.

## Passo 4 — Agente de compatibilidade e alertas
- Nota de compatibilidade com LLM em relação ao perfil e aos projetos, resumo de editais e alertas (e-mail ou Telegram).

## Pontos de atenção
- Upwork e GeekHunter exigem login e bloqueiam robôs; scraping pode violar os termos. Preferir APIs, RSS e alertas por e-mail das próprias plataformas quando existirem.
- Respeitar robots.txt e limitar a frequência de acesso.

## Status (30/11/2026)
- Passo 1 ✓ `docs/FONTES.md`, `config/profile.json`, `config/sources.json`
- Passo 2 ✓ backend NestJS (SQLite embutido no lugar do Postgres, para simplificar o uso pessoal) e painel Angular
- Passo 3 ✓ 14 fontes ativas + 4 genéricas a calibrar; Upwork desativado
- Passo 4 ✓ nota por palavras-chave, avaliação opcional com Claude e alertas no Telegram
- Próximo: rodar no PC, conferir quais fontes coletam de verdade e ajustar parsers/seletores que falharem.

## Passo 5 — Máquina de propostas (01/12/2026)

Feito:
- Interface reorganizada por tarefa: Hoje · Pipeline · Explorar · Arsenal · ⚙ Fontes, painel lateral com dossiê, atalhos de teclado,
  indicador único de coleta, classes A/B/C unificadas.
- Agentes: batedor, estrategista (adequação × chance), redator (2 variantes por plataforma), crítico, sentinela, entrevistador,
  auditor de perfil, retrospectiva. Envio sempre humano ("Copiar e abrir" + "Já enviei esta").
- Banco com migrações versionadas; tabelas de inteligência, propostas, eventos, arsenal e chave-valor.
- Coleta rápida de freelas (20 min), ataque automático da classe A, digest diário, penalidade por concorrência.
- Doutrina em `docs/ESTRATEGIA.md`.

Próximos:
- Cadastrar o Arsenal real (provas completas com resultado e link) e publicar o portfólio.
- Instalar o Chromium do Playwright (`npx playwright install chromium` em `backend/`): sem ele o Workana responde 403 e não coleta.
- Validar os agentes com chave da Anthropic em 3 jobs reais (Workana, 99Freelas, Upwork via Colar vaga).
- Detectar job encerrado/contratado na página (Sentinela) e respostas por e-mail das plataformas.

