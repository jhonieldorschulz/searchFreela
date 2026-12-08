/** Coleta pela linha de comando, sem subir o servidor: npm run collect [-- fonte] */
import 'reflect-metadata';
import { loadDotEnv } from '../common/config';
loadDotEnv();
process.env.COLLECT_ON_START = 'false';
// a coleta só enfileira ataques; quem processa a esteira é a API
process.env.ATTACK_WORKER = 'off';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { CollectService } from '../collectors/collect.service';

(async () => {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['log', 'warn', 'error'] });
  const summary = await app.get(CollectService).run(process.argv[2]);
  console.table(summary.sources);
  console.log(`Novos: ${summary.newTotal} · Avaliados por IA: ${summary.llmEvaluated} · Alertados: ${summary.alerted}`);
  await app.close();
  process.exit(0);
})();
