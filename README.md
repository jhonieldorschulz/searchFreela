# searchFreela

Painel open source que monitora **freelas**, **vagas remotas (PJ)** e **editais de fomento** e, com agentes de IA,
escolhe as batalhas ganháveis, escreve propostas com prova real do seu portfólio e acompanha cada uma até o contrato.
O envio é sempre feito por você (as plataformas banem robôs).

A doutrina está em [docs/ESTRATEGIA.md](docs/ESTRATEGIA.md).

## Como o painel se organiza

| Aba | Para quê |
|---|---|
| **Hoje** | Meta do dia, propostas prontas para revisar, fila de decisão (atalhos `J`/`K`/`A`/`X`), follow-ups e **Colar vaga** (Upwork e qualquer job fora do radar). |
| **Pipeline** | Kanban Preparando → Enviada → Em conversa → Ganho/Perdido, funil de 30 dias por plataforma e variante, retrospectiva. |
| **Explorar** | Tudo que foi coletado (freelas, vagas remotas, editais) com filtros. |
| **Arsenal** | Provas de competência (portfólio honesto), lacunas do mercado, perfil e auditor de perfil por plataforma. |
| **⚙ Fontes** | Saúde de cada coletor. |

Clique em qualquer job para abrir o **dossiê**: análise do estrategista, duas propostas revisadas, **Copiar e abrir**,
**Já enviei esta**, registro de respostas e gerador de follow-up.

## Agentes

Orquestrados com **LangGraph** e **LangChain**, movidos a **OpenRouter** (modelos gratuitos), Ollama local ou Anthropic.
Um **grafo de conhecimento** (skills × jobs × provas) alimenta o estrategista (GraphRAG), a aba **Terreno** e o
**copiloto** (agente ReAct). As mesmas ferramentas ficam disponíveis por **MCP** para o Claude Code/Desktop.
Arquitetura, cota gratuita e como criar seus próprios agentes: [docs/ARQUITETURA.md](docs/ARQUITETURA.md).

Para ligar sem custo: crie uma chave em https://openrouter.ai/keys e coloque em `OPENROUTER_API_KEY` no `backend/.env`.

| Agente | O que faz |
|---|---|
| Batedor | Abre a página do job e extrai texto completo e nº de propostas concorrentes. |
| Estrategista | Avalia adequação e **chance de vitória**; nota final = média geométrica das duas; decide atacar ou ignorar. |
| Redator | Escreve 2 variantes no formato e idioma da plataforma, citando só provas do Arsenal. |
| Crítico | Pontua pela rubrica, remove experiência inventada e reescreve (até 2 rodadas). |
| Sentinela | Follow-ups D+2/D+5 e resumo diário no Telegram. |
| Entrevistador / Auditor | Transforma anotações em estudos de caso; gera perfil e serviços por plataforma. |
| Retrospectiva | Lê o funil e sugere ajustes semanais. |

- **Backend:** NestJS 11 + SQLite embutido do Node (`node:sqlite`) + coletores (fetch/cheerio, Playwright opcional)
- **Frontend:** Angular 21 (standalone, signals, OnPush, zoneless) + Tailwind 3.4
- **Nota:** palavras-chave do `config/profile.json` (grátis) e, opcionalmente, avaliação com Claude
- **Alertas:** Telegram (opcional)

## Como rodar com Docker (recomendado)

Requer Docker Desktop (Windows/macOS) ou Docker Engine + Compose v2 (Linux).

```bash
git clone https://github.com/jhonieldorschulz/searchFreela.git
cd searchFreela
cp backend/.env.example backend/.env     # opcional: chaves e agenda (no Windows: copy)
docker compose up -d --build
```

- Painel: http://localhost:4280
- API: http://localhost:3080/api
- O banco fica no volume `searchfreela-data`. A pasta `config/` é montada do host, então editar o perfil não exige rebuild
  (só reinicie a API: `docker compose restart api`).
- Portas ocupadas? Defina `WEB_PORT`/`API_PORT` num arquivo `.env` na raiz (ex.: `WEB_PORT=4300`).
- Logs: `docker compose logs -f api` · Parar: `docker compose down` · Atualizar: `git pull && docker compose up -d --build`

## Como rodar sem Docker

Requer **Node.js 22.13 ou mais novo** (por causa do `node:sqlite`).

```bash
npm run setup          # instala raiz, backend e frontend
npm run dev            # API em http://localhost:3080/api e painel em http://localhost:4280
```

Ao subir, o backend já faz uma primeira coleta (`COLLECT_ON_START=true`) e depois repete a cada 3 horas
(`COLLECT_CRON`). Também dá para coletar pelo botão **Coletar agora** ou pela linha de comando:

```bash
npm run collect               # todas as fontes ativas
npm run collect -- workana    # só uma fonte
```

## Personalizar

| Arquivo | Para quê |
|---|---|
| `config/profile.json` | Semente do perfil: skills, palavras negativas, preferências e projetos (que viram provas no Arsenal na primeira execução). Depois disso, edite pela aba **Arsenal → Perfil**; as edições ficam no banco. **O arquivo do repositório é o perfil do autor: troque pelo seu.** |
| `config/sources.json` | Ligar/desligar fontes, trocar termos de busca e adicionar páginas de editais por seletor CSS (`generic`). |
| `backend/.env` | Porta, agenda da coleta, chave da Anthropic, Telegram e nota mínima de alerta. |

## Fontes

Veja `docs/FONTES.md`. Ativas: Workana, 99Freelas, Freelancer.com, GeekHunter, Programathor, Gupy,
Remotive, RemoteOK, We Work Remotely, Himalayas, Finep, CNPq, CEMIG e Fundação Araucária.
Upwork fica desativado (exige login e bloqueia robôs). EMBRAPII, SEBRAE, BNDES e FPTI estão como coletores
genéricos desativados até calibrar o seletor.

Sem Docker, se um site bloquear o acesso simples (HTTP 403), o coletor tenta abrir a página com o Chromium do
Playwright. Para isso, rode uma vez `npx playwright install chromium` dentro de `backend/`.

## Nota de compatibilidade

1. **Palavras-chave (sempre):** 0 a 100, com os motivos visíveis em "detalhes" no card.
   Em freelas, a concorrência pesa: mais de 25 propostas tira 10 pontos, mais de 50 tira 20, até 5 dá +5.
2. **Triagem por IA (opcional):** com um motor de IA configurado e cota sobrando, os itens novos com nota ≥ `LLM_MIN_KEYWORD_SCORE`
   (até `LLM_MAX_PER_RUN` por coleta) recebem nota e resumo. No plano gratuito ela pausa para reservar cota às propostas.
3. **Estrategista (opcional):** ao atacar um job, a nota passa a ser adequação × chance de vitória.

Classes: **A ≥ 70** (atacar), **B 50–69** (olhar), **C < 50** (ignorar), a mesma regra no backend, nos alertas e no painel.
Com OpenRouter `:free` ou Ollama não há custo; com Anthropic, o perfil e o Arsenal vão com cache de prompt.

## Alertas no Telegram

1. Fale com o `@BotFather`, crie um bot e copie o token para `TELEGRAM_BOT_TOKEN`.
2. Mande uma mensagem para o bot e pegue o `chat.id` em `https://api.telegram.org/bot<TOKEN>/getUpdates`.
3. Preencha `TELEGRAM_CHAT_ID` e ajuste `ALERT_MIN_SCORE` (padrão 70).

Sem Telegram configurado, os alertas aparecem só no log do backend.

## API

| Método | Rota | Descrição |
|---|---|---|
| GET | `/api/items?kind=&source=&status=&q=&minScore=&sort=&page=` | Lista paginada (`ApiResponse<T> = { data, error, meta }`) |
| PATCH | `/api/items/:id` | `{ status, notes }` |
| POST | `/api/items/:id/evaluate` | Avalia com IA na hora |
| GET | `/api/stats` · `/api/sources` | Contadores e saúde das fontes |
| POST | `/api/collect?source=&wait=true` | Dispara coleta |
| POST | `/api/sources/import` | Coleta assistida: `{ url, html }` da listagem aberta no seu navegador (favorito em Fontes) |
| POST | `/api/rescore` | Recalcula notas após editar o perfil |
| GET | `/api/items/:id/dossier` | Análise, propostas, eventos e estado do ataque |
| POST | `/api/items/:id/attack?force=` | Põe o job na esteira (batedor → estrategista → redator → crítico) e responde na hora |
| GET | `/api/attacks?hours=24` | Esteira: rodando, fila (com posição), terminados, cota e estimativa |
| POST | `/api/attacks` | Enfileira vários jobs `{ ids, force? }` sem bloquear |
| POST | `/api/attacks/:id/cancel` · `/retry` | Cancela (na fila ou rodando) ou tenta de novo (ignorado volta forçado) |
| POST | `/api/attacks/cancel-queued` | Esvazia a fila; os que estão rodando terminam |
| DELETE | `/api/attacks/finished` | Tira os terminados da lista (propostas continuam salvas) |
| GET | `/api/proposals/ready` | Propostas pré-encaminhadas: rascunhos prontos, melhor variante primeiro |
| POST | `/api/items/import` | `{ url?, text?, title? }`: "Colar vaga" |
| POST | `/api/items/:id/events` · `/api/items/:id/followup` | Registra resposta/ganho/perda · gera follow-up |
| PATCH | `/api/proposals/:id` · POST `/api/proposals/:id/sent` | Edita rascunho · marca como enviada |
| GET | `/api/funnel` · POST `/api/retro` · POST `/api/digest` | Funil 30d · retrospectiva · digest no Telegram |
| GET/PUT | `/api/profile` · POST `/api/profile/audit` | Perfil editável · auditor por plataforma |
| GET/POST/PATCH/DELETE | `/api/evidence` · POST `/api/evidence/draft` · GET `/api/evidence/gaps` | Arsenal, entrevistador, lacunas |
| GET | `/api/portfolio.html?lang=en` | Portfólio público gerado do Arsenal |
| GET | `/api/llm/status` | Motor de IA ativo, modelos e cota do dia |
| POST | `/api/copilot` | Pergunta ao copiloto (`{message, threadId?}`); devolve resposta e ferramentas usadas |
| GET | `/api/graph/terrain` | Skills por oportunidade (demanda × concorrência × prova) |
| GET | `/api/graph/niches` | Nichos detectados (comunidades de skills) |
| GET | `/api/graph/overview` | Recorte do grafo para desenhar |
| GET | `/api/graph/items/:id` | Skills, provas ligadas e jobs parecidos de um job |
| POST | `/api/graph/rebuild` | Reconstrói o grafo agora |

## Testes

```bash
npm test   # parsers, nota, banco, funil e pipeline de agentes (LLM simulado)
```

## Boa convivência com os sites

Coleta a cada 3 h (freelas a cada 20 min, só as páginas de listagem), pausa entre páginas, timeout de 20 s, sem login automatizado e sem contornar CAPTCHA.
Os sites mudam o HTML de vez em quando: quando uma fonte ficar vermelha na página **Fontes**, o parser dela
(`backend/src/collectors/parsers.ts`) precisa de ajuste.

## Contribuindo

Contribuições são bem-vindas: novas fontes (um parser em `backend/src/collectors/parsers.ts`, um teste com fixture em
`backend/test/` e uma entrada em `backend/src/collectors/registry.ts`), calibrar os coletores genéricos de editais e
melhorias no painel. Abra uma issue ou um pull request.

## Licença

[MIT](LICENSE) © Jhoni Eldor Schulz / Huppers Soluções Inteligentes
