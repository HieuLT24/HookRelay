import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { DeliveryEngineModule } from './infrastructure/delivery-engine/delivery-engine.module';
import { DeliveryDispatcher } from './infrastructure/queue/delivery-dispatcher';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(DeliveryEngineModule);
  app.enableShutdownHooks();
  app.get(DeliveryDispatcher).start();
}

void bootstrap();
