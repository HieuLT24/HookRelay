import { Module } from '@nestjs/common';
import { ApiKeysModule } from '../api-keys/api-keys.module';
import { EventsController } from './events.controller';
import { EventsService } from './events.service';

import { AuthModule } from '../auth/auth.module';

@Module({ imports: [ApiKeysModule, AuthModule], controllers: [EventsController], providers: [EventsService] })
export class EventsModule {}
