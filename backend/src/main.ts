import 'reflect-metadata';
import { loadDotEnv } from './common/config';
loadDotEnv();
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableCors({ origin: [/^http:\/\/localhost:\d+$/] });
  const port = Number(process.env.PORT ?? 3080);
  await app.listen(port);
  console.log(`searchFreela API em http://localhost:${port}/api`);
}
bootstrap();
