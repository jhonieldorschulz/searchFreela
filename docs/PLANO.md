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

## Passo 6 — Agentes próprios, sem custo (01/12/2026)

- Motor plugável: OpenRouter (modelos gratuitos, fallback entre modelos), Ollama/LM Studio local, Anthropic opcional.
- Orquestração do ataque em LangGraph (grafo com rota condicional e laço de revisão), no padrão dos projetos UNIPDS.
- Saída estruturada com 3 redes: response_format, schema no prompt, validação Zod com reparo.
- Cota diária com reserva para ataques (50 req/dia do OpenRouter gratuito ≈ 11 ataques).
- Defesa contra prompt injection em 3 camadas (entrada, isolamento, saída).
- Documentado em `docs/ARQUITETURA.md`, com o passo a passo para criar novos agentes.

## Passo 7 — Grafo de conhecimento, copiloto e MCP (01/12/2026)

- Grafo de conhecimento em SQLite (`kg_nodes`/`kg_edges`): ontologia de skills, IDF, Jaccard, 2 saltos, comunidades.
- GraphRAG no grafo de ataque: o batedor entrega ao estrategista provas ligadas e batalhas parecidas.
- Aba **Terreno**: mapa do grafo, nichos e tabela de oportunidade por skill.
- Copiloto: agente ReAct escrito em LangGraph, com memória por conversa e limite de passos.
- 8 ferramentas LangChain compartilhadas entre o copiloto e o servidor MCP (stdio; `.mcp.json` na raiz).

## Passo 8 — Teste real com modelos gratuitos (02/12/2026)

3 ataques reais (99Freelas, Workana via "Colar vaga", Upwork via "Colar vaga") + copiloto, só com modelos `:free`.

- **Estratégia:** acertou nos 3. Todos "ignorar", com motivos corretos: 73 propostas e orçamento de R$ 50;
  USD 50-100 para sistema enterprise com cliente sem pagamento verificado e risco de LGPD; 50+ propostas em 23 min
  e cliente com US$ 100 gastos.
- **Português:** bom. Texto direto, plano em etapas, perguntas técnicas pertinentes.
- **Problema grave achado:** invenção de experiência (ex.: "já fiz esse trio exato"), com o crítico aprovando.
  Corrigido com a checagem de fatos por citação (`claims.ts`, ver ARQUITETURA.md).
- **Outros ajustes:** `openrouter/free` sorteou um modelo de 1,7B (resposta vazia) → lista fixa de modelos +
  nova tentativa com espera em 429 do provedor; preço da proposta amarrado ao da análise; ids internos removidos;
  o mínimo de R$ 100/h era lido como US$ 100/h no Upwork → o dossiê agora escreve moeda e conversão por extenso.
- **Copiloto:** tool calling funcionou (buscar_jobs, grafo_do_job em paralelo, memória entre turnos). Ajustes:
  nada de estimar concorrência, "interessa" não é resultado (o grafo agora entrega `desfecho` e `skills_sem_prova`),
  resultados de chamadas paralelas casados por `tool_call_id`.
- **Custo:** ataque ≈ 4-6 requisições e 3-8 min; pergunta ao copiloto ≈ 2-3 requisições. Cota: 50/dia.

Próximos:
- Preencher o Arsenal com problema/solução/resultado reais: é o maior gargalo de qualidade agora.
- Instalar o Chromium do Playwright (coletor do Workana e "Colar vaga" por link).
- Comparar com Ollama `qwen3:8b` local na RTX 3050.

