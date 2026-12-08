# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Projeto em português (código, comentários, docs, commits e UI). Mantenha esse idioma.

## O que é

Painel que coleta freelas, vagas remotas PJ e editais; dá nota por palavras-chave; e, com agentes LLM (LangGraph),
escolhe jobs e escreve propostas citando só provas reais do portfólio ("Arsenal"). **Nada é enviado automaticamente**:
o usuário envia as propostas à mão (as plataformas banem robôs). Não adicione login automatizado nem contorno de CAPTCHA.

Monorepo com três `package.json`: raiz (só `concurrently`), `backend/` (NestJS 11) e `frontend/` (Angular 21).
Requer **Node ≥ 22.13** por causa do `node:sqlite` embutido.

## Comandos

```powershell
npm run setup                 # instala raiz, backend e frontend
npm run dev                   # API em :3080/api + painel em :4280 (proxy /api -> 3080)
npm test                      # = jest --runInBand no backend (só o backend tem testes)
npm run collect               # coleta todas as fontes ativas; `npm run collect -- workana` para uma
docker compose up -d --build  # painel :4280, API :3080 (portas via WEB_PORT/API_PORT no .env da raiz)
```

Dentro de `backend/`:

```powershell
npm run build                                   # tsc -p tsconfig.build.json -> dist/
npx jest test/parsers.spec.ts                   # um arquivo de teste
npx jest test/agents.spec.ts -t "batedor"       # um describe/it pelo nome
npm run mcp                                     # build + servidor MCP (stdio)
node scripts/mcp-smoke.mjs                      # (da raiz: node backend/scripts/mcp-smoke.mjs) teste de fumaça do MCP
```

Não há lint configurado; o frontend usa Prettier (`frontend/.prettierrc`). O backend não usa `ts-node` em produção:
`dev`, `collect` e `mcp` compilam com `tsc` e rodam `dist/`.

O `.claude/launch.json` tem `api-preview` (porta 3081, banco `data/preview.db`, coleta/cron/LLM desligados) e
`web-preview` (porta 4281, usa `frontend/proxy.preview.json`, que é local e fica fora do git).
A skill de projeto `subir-local` sobe tudo via Docker e relata a saúde das fontes.

## Arquitetura

Leitura obrigatória antes de mexer em agentes, grafo, LLM ou MCP: `docs/ARQUITETURA.md` (mapa conceito → arquivo).
Doutrina de negócio: `docs/ESTRATEGIA.md`. Fontes: `docs/FONTES.md`.

**Fluxo:** coletores → SQLite → nota por palavras-chave → triagem LLM opcional (só com cota sobrando) →
grafo de ataque (LangGraph) → rascunhos de proposta → usuário envia.

### Backend (`backend/src/`)

- **Wiring:** um único `AppModule` (sem módulos Nest por feature). `LlmService` é criado por fábrica e escolhe o
  provedor pelo `.env` (`LLM_PROVIDER` ou o primeiro com credencial: OpenRouter, Ollama/OpenAI-compatível, Anthropic).
- **Config:** `common/config.ts` carrega `backend/.env` sem dotenv (variáveis já no ambiente têm precedência) e lê
  `config/*.json` da raiz (ou `CONFIG_DIR`). `config/profile.json` é só **semente**: depois do primeiro boot o perfil e
  o Arsenal vivem no banco.
- **Banco:** `db/database.service.ts` usa `node:sqlite` (`DatabaseSync`, síncrono) com uma lista `MIGRATIONS` indexada;
  para mudar o schema, **acrescente** uma migração ao fim, nunca edite as antigas. `db/work.repo.ts` concentra as tabelas
  da máquina de propostas (propostas, eventos do funil, arsenal, chave-valor, cota do LLM). IDs de item = sha1 de
  `source|externalId`.
- **Coletores:** `collectors/registry.ts` monta a lista a partir de `parsers.ts` + `config/sources.json`
  (`overrides` e coletores `generic` por seletor CSS). Nova fonte = parser em `parsers.ts` + fixture HTML em
  `backend/test/fixtures/` + teste em `parsers.spec.ts` + entrada no registry. `http.ts` cai para Playwright
  (dependência opcional) quando recebe 403.
- **Classes A/B/C:** regra única em `scoring/classes.ts` (A ≥ 70, B ≥ 50), **espelhada à mão** em
  `frontend/src/app/domain/kinds.ts`. Mudou uma, mude a outra.
- **Agentes:** `agents/attack.graph.ts` (batedor → estrategista → redator → crítico em laço → salvar) recebe
  dependências por `AttackDeps`, por isso é testável sem rede (`test/agents.spec.ts`, LLM simulado). Saídas do LLM são
  sempre schemas Zod (`agents/schemas.ts`) via `llm.structured(...)`, com reparo automático (`llm/structured.ts`).
- **"O modelo cita, o código confere":** `agents/claims.ts` verifica se as afirmações de experiência existem no
  perfil/Arsenal e corta as que não têm prova. `security/guards.ts` trata texto de job como não confiável
  (`scanUntrusted`, `fenceUntrusted`) e barra contato/links proibidos na proposta (`guardProposal`). Não enfraqueça
  essas camadas ao mexer em prompts.
- **Cota:** cada chamada de LLM conta numa cota diária (`LLM_DAILY_LIMIT`, padrão 45 no OpenRouter grátis) com
  reserva para ataques; a triagem só usa o que sobra. Evite chamadas extras em loops.
- **Grafo de conhecimento:** `graph/knowledge-graph.service.ts`, property graph em `kg_nodes`/`kg_edges` no mesmo
  SQLite; reconstrói quando muda a impressão digital dos dados. `graph/skills.ts` é a ontologia de apelidos de skill.
- **Ferramentas e MCP:** as ferramentas LangChain de `agents/tools.ts` servem ao copiloto ReAct
  (`agents/copilot.graph.ts`) e ao servidor MCP (`mcp/server.ts`, registrado em `.mcp.json`; requer `npm run build`).
  O MCP chama a API em `POST /api/tools/:nome` e só abre o banco local se a API estiver fora; nunca faça a API e o MCP
  abrirem o mesmo arquivo SQLite (WAL entre Docker e Windows corrompe). O MCP loga só em stderr (stdout é o protocolo).
- **API:** todas as respostas no formato `ApiResponse<T> = { data, error, meta }`. Rotas listadas no `README.md`.

### Frontend (`frontend/src/app/`)

Angular 21 standalone, signals, OnPush, zoneless, Tailwind 3.4. `core/api.service.ts` (HTTP) e `core/app-state.ts`
(estado global em signals); uma pasta por aba em `features/` (rotas lazy em `app.routes.ts`); `shared/` tem o dossiê
(`item-drawer.ts`) e o copiloto. A aba Terreno desenha o grafo com layout de forças próprio, sem biblioteca.

### Testes

Jest + ts-jest em `backend/test/`, com `process.env.DB_PATH = ':memory:'` no topo de cada spec que usa banco.
Parsers são testados contra HTML salvo em `test/fixtures/`. Nenhum teste chama rede ou LLM real.
