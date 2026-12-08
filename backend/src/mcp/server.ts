/**
 * Servidor MCP do searchFreela (stdio): expõe as mesmas ferramentas LangChain do copiloto para qualquer
 * cliente MCP (Claude Code, Claude Desktop, IDEs, Inspector). Compartilha o banco com a API.
 *
 *   npm run build && node dist/mcp/server.js
 *
 * Em stdio, stdout é o canal do protocolo: todo log vai para stderr.
 */
import 'reflect-metadata';
import { loadDotEnv, CONFIG_DIR } from '../common/config';
loadDotEnv();
// este processo só atende ferramentas: nada de coletas agendadas
// nem esteira de ataques: quem processa a fila é a API (sem ela, atacar_job roda direto, um por vez)
Object.assign(process.env, { COLLECT_ON_START: 'false', COLLECT_CRON: 'off', COLLECT_FREELA_CRON: 'off', DIGEST_CRON: 'off', ATTACK_WORKER: 'off' });
import { LoggerService } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { z } from 'zod';
import { AppModule } from '../app.module';
import { CopilotService } from '../agents/copilot.service';

class StderrLogger implements LoggerService {
  private out(level: string, msg: unknown, ctx?: unknown) {
    process.stderr.write(`[${level}]${ctx ? ` [${ctx}]` : ''} ${String(msg)}\n`);
  }
  log(m: unknown, c?: unknown) { this.out('log', m, c); }
  warn(m: unknown, c?: unknown) { this.out('warn', m, c); }
  error(m: unknown, c?: unknown) { this.out('error', m, c); }
}

/** API do searchFreela que o MCP usa quando está no ar. Padrão: a stack Docker (porta 3080). */
const API_URL = (process.env.SEARCHFREELA_API_URL ?? 'http://localhost:3080/api').replace(/\/$/, '');
let lastMode = '';

function mode(m: string) {
  if (m !== lastMode) process.stderr.write(`Ferramentas via ${m}\n`);
  lastMode = m;
}

/**
 * Executa a ferramenta na API. Devolve null quando a API não está no ar (ou é uma versão antiga, sem /tools):
 * aí o chamador usa o banco local. Erro da própria ferramenta (id inexistente, argumento inválido) sobe como erro.
 */
async function viaApi(name: string, args: Record<string, unknown>): Promise<string | null> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}/tools/${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(args ?? {}),
      // atacar_job demora minutos com modelos gratuitos; as outras respondem em milissegundos
      signal: AbortSignal.timeout(name === 'atacar_job' ? 900_000 : 30_000),
    });
  } catch (e) {
    if ((e as Error).name === 'TimeoutError') throw new Error(`A API em ${API_URL} não respondeu a tempo.`);
    mode(`banco local (API fora do ar em ${API_URL})`);
    return null;
  }
  const body = (await res.json().catch(() => null)) as { data?: { text?: string }; message?: string | string[] } | null;
  if (res.ok && typeof body?.data?.text === 'string') {
    mode(`API ${API_URL}`);
    return body.data.text;
  }
  const msg = Array.isArray(body?.message) ? body!.message.join('; ') : body?.message ?? `erro ${res.status}`;
  if (res.status === 404 && !/Ferramenta desconhecida|não encontrad/i.test(msg)) {
    mode(`banco local (a API em ${API_URL} é de uma versão sem /tools: reconstrua a stack)`);
    return null;
  }
  throw new Error(msg);
}

async function localInvoke(t: { invoke(a: unknown): Promise<unknown> } | unknown, args: Record<string, unknown>) {
  const out = await (t as { invoke(a: unknown): Promise<unknown> }).invoke(args);
  return typeof out === 'string' ? out : JSON.stringify(out);
}

const READ_ONLY = new Set(['buscar_jobs', 'ver_job', 'grafo_do_job', 'mapa_do_terreno', 'nichos', 'funil', 'pendencias']);

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: new StderrLogger() });
  const tools = app.get(CopilotService).tools();
  const server = new McpServer({ name: 'searchfreela', version: '0.2.0' });

  for (const t of tools) {
    server.registerTool(
      t.name,
      {
        description: t.description,
        inputSchema: (t.schema as z.ZodObject<z.ZodRawShape>).shape,
        annotations: { readOnlyHint: READ_ONLY.has(t.name), destructiveHint: false, openWorldHint: t.name === 'atacar_job' },
      },
      async (args: Record<string, unknown>) => {
        try {
          // 1º a API (Docker ou npm run dev), que é a dona do banco de verdade; sem ela, o banco local
          const remote = await viaApi(t.name, args);
          const text = remote ?? (await localInvoke(t, args));
          return { content: [{ type: 'text' as const, text }] };
        } catch (e) {
          return { isError: true, content: [{ type: 'text' as const, text: (e as Error).message }] };
        }
      },
    );
  }

  // Recurso: a doutrina de ataque, para o cliente MCP ler como contexto
  const doctrine = path.resolve(CONFIG_DIR, '..', 'docs', 'ESTRATEGIA.md');
  server.registerResource(
    'doutrina',
    'searchfreela://doutrina',
    { title: 'Doutrina de ataque (A Arte da Guerra aplicada a freelas)', mimeType: 'text/markdown' },
    async (uri) => ({ contents: [{ uri: uri.href, text: fs.existsSync(doctrine) ? fs.readFileSync(doctrine, 'utf-8') : '(docs/ESTRATEGIA.md não encontrado)' }] }),
  );

  // Prompt pronto: o plano do dia
  server.registerPrompt(
    'plano_do_dia',
    { title: 'Plano do dia', description: 'Pendências, melhores alvos e terreno, em ordem de ação.' },
    () => ({
      messages: [{
        role: 'user' as const,
        content: {
          type: 'text' as const,
          text: 'Use as ferramentas do searchfreela: veja pendencias, os 5 melhores jobs classe A (buscar_jobs) e o mapa_do_terreno. ' +
            'Monte meu plano de hoje em até 8 passos, citando ids. Não chame atacar_job sem eu pedir.',
        },
      }],
    }),
  );

  await server.connect(new StdioServerTransport());
  process.stderr.write(`searchFreela MCP pronto (${tools.length} ferramentas; API: ${API_URL}, com o banco local como reserva)\n`);
  const close = async () => { await app.close(); process.exit(0); };
  process.on('SIGINT', close);
  process.on('SIGTERM', close);
}

main().catch((e) => {
  process.stderr.write(`Falha ao iniciar o MCP: ${(e as Error).stack}\n`);
  process.exit(1);
});
