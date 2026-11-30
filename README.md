# searchFreela

Painel open source que monitora **freelas**, **vagas remotas (PJ)** e **editais de fomento**, dá uma nota de
compatibilidade com o seu perfil e projetos, e avisa quando aparece algo bom.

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

Usa o Claude Code? A skill `.claude/skills/subir-local` faz esses passos e informa a situação de cada fonte:
peça "suba o searchFreela localmente".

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
| `config/profile.json` | Suas skills (fortes, médias, domínio), palavras negativas, preferências e os projetos que buscam editais. Depois de editar, clique em **Recalcular notas** na página Fontes. **O arquivo do repositório é o perfil do autor: troque pelo seu.** |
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
2. **IA (opcional):** com `ANTHROPIC_API_KEY` no `backend/.env`, os itens novos com nota ≥ `LLM_MIN_KEYWORD_SCORE`
   (até `LLM_MAX_PER_RUN` por coleta) recebem nota e resumo do Claude (`LLM_MODEL`, padrão `claude-opus-5-5`,
   esforço baixo e fallback automático do servidor se o modelo recusar). Também há o botão **avaliar com IA** em cada card.
   Isso gera custo na sua conta da Anthropic.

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
| POST | `/api/rescore` | Recalcula notas após editar o perfil |

## Testes

```bash
npm test   # parsers de cada fonte, nota e banco
```

## Boa convivência com os sites

Coleta a cada 3 h, pausa entre páginas, timeout de 20 s, sem login automatizado e sem contornar CAPTCHA.
Os sites mudam o HTML de vez em quando: quando uma fonte ficar vermelha na página **Fontes**, o parser dela
(`backend/src/collectors/parsers.ts`) precisa de ajuste.

## Contribuindo

Contribuições são bem-vindas: novas fontes (um parser em `backend/src/collectors/parsers.ts`, um teste com fixture em
`backend/test/` e uma entrada em `backend/src/collectors/registry.ts`), calibrar os coletores genéricos de editais e
melhorias no painel. Abra uma issue ou um pull request.

## Licença

[MIT](LICENSE) © Jhoni Eldor Schulz / Huppers Soluções Inteligentes
