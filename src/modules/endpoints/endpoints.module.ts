import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { EndpointUrlValidationService } from './endpoint-url-validation.service';
import { EndpointsController } from './endpoints.controller';
import { EndpointsService } from './endpoints.service';

@Module({
  imports: [AuthModule], controllers: [EndpointsController],
  providers: [EndpointsService, EndpointUrlValidationService], exports: [EndpointUrlValidationService],
})
export class EndpointsModule {}
