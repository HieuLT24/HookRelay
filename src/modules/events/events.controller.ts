import { Body, Controller, Get, Param, Query, ParseUUIDPipe, Headers, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { ApiAcceptedResponse, ApiBadRequestResponse, ApiConflictResponse, ApiHeader, ApiSecurity, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { ApiKeyGuard, ProducerRequest } from '../api-keys/api-key.guard';
import type { Request } from 'express';
import { AuthenticatedUser } from '../auth/auth.types';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ApiBearerAuth } from '@nestjs/swagger';
import { CreateEventDto, ListEventsDto } from './events.dto';
import { EventsService } from './events.service';

@ApiTags('Events')
@Controller('events')
export class EventsController {
  constructor(private readonly events: EventsService) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  list(@Req() request: Request & { user: AuthenticatedUser }, @Query() query: ListEventsDto) {
    return this.events.list(request.user.id, query);
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  detail(@Req() request: Request & { user: AuthenticatedUser }, @Param('id', ParseUUIDPipe) id: string) {
    return this.events.detail(request.user.id, id);
  }

  @Post()
  @HttpCode(202)
  @UseGuards(ApiKeyGuard)
  @ApiSecurity('producer')
  @ApiHeader({ name: 'Idempotency-Key', required: false, description: '1–255 visible ASCII characters, scoped to tenant' })
  @ApiAcceptedResponse({ description: 'Event and pending deliveries committed', schema: { properties: { eventId: { type: 'string', format: 'uuid' } } } })
  @ApiBadRequestResponse({ description: 'Invalid body/header; maximum body size is 256 KiB (413)' })
  @ApiUnauthorizedResponse({ description: 'Active producer API key required' })
  @ApiConflictResponse({ description: 'Same Idempotency-Key with different content' })
  create(@Req() request: ProducerRequest, @Body() dto: CreateEventDto, @Headers('idempotency-key') key?: string) {
    return this.events.ingest(request.user.id, dto, key);
  }
}
