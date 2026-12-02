---
name: subir-local
description: Sobe o searchFreela em localhost com Docker Compose (painel na porta 4280, API na 3080), espera a primeira coleta e informa a situação de cada fonte. Use quando pedirem para rodar, subir, iniciar ou reiniciar o projeto localmente.
---

# Subir o searchFreela em localhost

Rode estes passos na máquina do usuário, na raiz do repositório (onde está o `docker-compose.yml`).
No Windows use PowerShell; no Linux/macOS, os equivalentes em bash.

## Passos

1. **Docker pronto.** Rode `docker info`. Se falhar, abra o Docker Desktop
   (Windows: `"C:\Program Files\Docker\Docker\Docker Desktop.exe"`) e espere até 2 minutos.
   Se continuar sem resposta, pare e avise. Sem Docker, use a seção "Sem Docker".
2. **Arquivo `.env`.** Se `backend/.env` não existir, copie de `backend/.env.example`.
   Nunca mostre nem registre os valores de chaves que estejam nele.
   Os agentes (ataque, copiloto) precisam de `OPENROUTER_API_KEY` (gratuita); sem ela o radar funciona, mas sem IA.
   Para saber se está definida, verifique só se a linha tem valor, sem imprimi-lo.
3. **Portas.** O padrão é 4280 (painel) e 3080 (API). Confira se estão livres
   (Windows: `netstat -ano | findstr ":4280 :3080"`; bash: `lsof -i :4280 -i :3080`).
   Se alguma estiver ocupada, não pare o processo que a usa: crie um `.env` na raiz com `WEB_PORT=` e/ou `API_PORT=`
   apontando para portas livres e use essas portas nos passos seguintes.
4. **Subir.** `docker compose up -d --build`. O primeiro build leva alguns minutos.
   Se falhar, mostre o trecho do erro; corrija apenas se for problema do projeto e tente de novo no máximo 3 vezes.
5. **API no ar.** Consulte `http://localhost:3080/api/stats` a cada 2 s, por até 60 s
   (PowerShell: `Invoke-RestMethod http://localhost:3080/api/stats`). Sem resposta, mostre
   `docker compose logs api --tail 50` e pare.
6. **Primeira coleta.** Ela começa sozinha ao subir. Espere `data.running` ficar `false` em `/api/stats` (até ~5 min).
   Todas as respostas da API vêm no formato `{ "data": ..., "error": null }`.
7. **Relatório.** Leia `/api/stats` e `/api/sources` e responda com:
   - o link do painel: http://localhost:4280 (ou a porta escolhida);
   - total de itens por tipo (freela, vaga, edital);
   - fontes ativas com erro, com a mensagem de `lastRun.error`.
   Fonte com erro geralmente significa que o site mudou o HTML ou bloqueou o acesso: o parser fica em
   `backend/src/collectors/parsers.ts`.

## Comandos úteis

| Ação | Comando |
|---|---|
| Logs da API | `docker compose logs -f api` |
| Coletar agora | `Invoke-RestMethod -Method Post "http://localhost:3080/api/collect?wait=true"` |
| Recalcular notas após editar `config/profile.json` | `docker compose restart api` e depois `POST /api/rescore` |
| Parar | `docker compose down` (o banco continua no volume `searchfreela-data`) |
| Atualizar | `git pull` e `docker compose up -d --build` |
| Apagar o banco | `docker compose down -v`. **Pergunte antes**: apaga o histórico e os status marcados. |

## Sem Docker

Requer Node.js 22.13 ou mais novo (`node -v`). Na raiz: `npm run setup` e depois `npm run dev`.
O painel fica em http://localhost:4280 e a API em http://localhost:3080/api.
