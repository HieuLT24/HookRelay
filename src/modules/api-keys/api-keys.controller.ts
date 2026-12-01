import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiNotFoundResponse, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { Request } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AuthenticatedUser } from '../auth/auth.types';
import { CreateApiKeyDto } from './api-keys.dto';
import { ApiKeysService } from './api-keys.service';

@ApiTags('API keys')
@ApiBearerAuth()
@ApiBadRequestResponse({ description: 'Invalid key name or identifier' })
@ApiUnauthorizedResponse({ description: 'JWT required' })
@UseGuards(JwtAuthGuard)
@Controller('api-keys')
export class ApiKeysController {
  constructor(private readonly apiKeys: ApiKeysService) {}

  @Post()
  @ApiConflictResponse({ description: 'Maximum of 10 active keys' })
  create(@Req() request: Request & { user: AuthenticatedUser }, @Body() dto: CreateApiKeyDto) {
    return this.apiKeys.create(request.user.id, dto);
  }

  @Get()
  list(@Req() request: Request & { user: AuthenticatedUser }) { return this.apiKeys.list(request.user.id); }

  @Delete(':id')
  @HttpCode(204)
  @ApiNotFoundResponse({ description: 'Key is inaccessible or revoked' })
  revoke(@Req() request: Request & { user: AuthenticatedUser }, @Param('id', ParseUUIDPipe) id: string) {
    return this.apiKeys.revoke(request.user.id, id);
  }
}
