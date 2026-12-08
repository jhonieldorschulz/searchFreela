import 'reflect-metadata';
import { loadDotEnv } from './common/config';
loadDotEnv();
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // a coleta assistida envia a página inteira da listagem (~150 KB a 2 MB)
  app.useBodyParser('json', { limit: '8mb' });
  app.enableCors({ origin: [/^http:\/\/localhost:\d+$/] });
  const port = Number(process.env.PORT ?? 3080);
  await app.listen(port);
  console.log(`searchFreela API em http://localhost:${port}/api`);
}
bootstrap();
