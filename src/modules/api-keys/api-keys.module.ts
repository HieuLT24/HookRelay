import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ApiKeysController } from './api-keys.controller';
import { ApiKeysService } from './api-keys.service';
import { ApiKeyGuard } from './api-key.guard';

@Module({
  imports: [AuthModule], controllers: [ApiKeysController],
  providers: [ApiKeysService, ApiKeyGuard], exports: [ApiKeyGuard, ApiKeysService],
})
export class ApiKeysModule {}
