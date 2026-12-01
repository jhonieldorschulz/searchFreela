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
Object.assign(process.env, { COLLECT_ON_START: 'false', COLLECT_CRON: 'off', COLLECT_FREELA_CRON: 'off', DIGEST_CRON: 'off' });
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
          const out = await (t as { invoke(a: unknown): Promise<unknown> }).invoke(args);
          return { content: [{ type: 'text' as const, text: typeof out === 'string' ? out : JSON.stringify(out) }] };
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
  process.stderr.write(`searchFreela MCP pronto (${tools.length} ferramentas)\n`);
  const close = async () => { await app.close(); process.exit(0); };
  process.on('SIGINT', close);
  process.on('SIGTERM', close);
}

main().catch((e) => {
  process.stderr.write(`Falha ao iniciar o MCP: ${(e as Error).stack}\n`);
  process.exit(1);
});
