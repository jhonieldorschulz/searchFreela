// Teste de fumaça do servidor MCP: sobe o servidor exatamente como o .mcp.json, mede o tempo até responder
// e chama algumas ferramentas. Uso (na raiz do repositório): node backend/scripts/mcp-smoke.mjs
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js';

const t0 = Date.now();
const ms = () => `${Date.now() - t0} ms`;
const transport = new StdioClientTransport({
  command: 'node',
  args: ['--disable-warning=ExperimentalWarning', 'backend/dist/mcp/server.js'],
  stderr: 'pipe',
  // o SDK só repassa variáveis "seguras"; DB_PATH precisa ir explícito (como no campo env do .mcp.json)
  env: { ...getDefaultEnvironment(), ...(process.env.DB_PATH ? { DB_PATH: process.env.DB_PATH } : {}) },
});
const errLines = [];
transport.stderr?.on('data', (d) => errLines.push(`[${ms()}] ${String(d).trim()}`));
const client = new Client({ name: 'smoke', version: '1.0.0' });
try {
  await client.connect(transport);
  console.log(`conectou em ${ms()}`);
  const { tools } = await client.listTools();
  console.log(`ferramentas (${tools.length}): ${tools.map((t) => t.name).join(', ')}`);
  for (const [name, args] of [['funil', {}], ['nichos', {}], ['buscar_jobs', { classe: 'A', limite: 3 }]]) {
    const r = await client.callTool({ name, arguments: args });
    console.log(`\n${name} (${ms()}):`, String(r.content?.[0]?.text ?? '').slice(0, 300));
  }
} catch (e) {
  console.log(`FALHOU em ${ms()}: ${e.message}`);
} finally {
  console.log('\n--- stderr do servidor ---\n' + errLines.join('\n').slice(0, 3000));
  await client.close().catch(() => undefined);
  process.exit(0);
}
