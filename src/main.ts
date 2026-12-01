import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { setupApi } from './common/setup-api';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  setupApi(app);
  app.enableShutdownHooks();
  const frontendOrigins = (process.env.FRONTEND_ORIGIN ?? 'http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  app.enableCors({ origin: frontendOrigins });
  await app.listen(process.env.PORT ?? 3000);
}

void bootstrap();
