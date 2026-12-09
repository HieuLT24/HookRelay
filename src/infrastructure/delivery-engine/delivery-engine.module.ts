import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { validateEnvironment } from '../../config/environment';
import { EndpointUrlValidationService } from '../../modules/endpoints/endpoint-url-validation.service';
import { PrismaModule } from '../../prisma/prisma.module';
import { DeliveryDispatcher } from '../queue/delivery-dispatcher';
import { DeliveryStore } from './delivery-store';
import { WebhookSender } from './webhook-sender';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, validate: validateEnvironment }), PrismaModule],
  providers: [EndpointUrlValidationService, WebhookSender, DeliveryStore, DeliveryDispatcher],
})
export class DeliveryEngineModule {}
