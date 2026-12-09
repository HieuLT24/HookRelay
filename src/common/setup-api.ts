import { INestApplication, ValidationPipe } from '@nestjs/common';
import { json } from 'express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

export function setupApi(app: INestApplication): void {
  app.setGlobalPrefix('api/v1');
  app.use(json({ limit: '256kb', strict: true }));
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  const config = new DocumentBuilder()
    .setTitle('HookRelay API')
    .setDescription('Durable event ingestion, webhook delivery and account-scoped attempt history.')
    .setVersion('0.1.0')
    .addBearerAuth()
    .addApiKey({ type: 'apiKey', in: 'header', name: 'Authorization', description: 'Bearer hr_live_<key>' }, 'producer')
    .build();
  SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, config));
}
