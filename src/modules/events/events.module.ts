import { Module } from '@nestjs/common';
import { ApiKeysModule } from '../api-keys/api-keys.module';
import { EventsController } from './events.controller';
import { EventsService } from './events.service';

@Module({ imports: [ApiKeysModule], controllers: [EventsController], providers: [EventsService] })
export class EventsModule {}
