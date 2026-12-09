import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiNotFoundResponse, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { Request } from 'express';
import { AuthenticatedUser } from '../auth/auth.types';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CreateEndpointDto, UpdateEndpointDto } from './endpoints.dto';
import { EndpointsService } from './endpoints.service';

type DashboardRequest = Request & { user: AuthenticatedUser };

@ApiTags('Endpoints')
@ApiBearerAuth()
@ApiBadRequestResponse({ description: 'Invalid fields or unsafe destination URL' })
@ApiUnauthorizedResponse({ description: 'JWT required' })
@ApiNotFoundResponse({ description: 'Endpoint is inaccessible or deleted' })
@UseGuards(JwtAuthGuard)
@Controller('endpoints')
export class EndpointsController {
  constructor(private readonly endpoints: EndpointsService) {}

  @Post()
  create(@Req() req: DashboardRequest, @Body() dto: CreateEndpointDto) { return this.endpoints.create(req.user.id, dto); }

  @Get()
  list(@Req() req: DashboardRequest) { return this.endpoints.list(req.user.id); }

  @Get(':id')
  detail(@Req() req: DashboardRequest, @Param('id', ParseUUIDPipe) id: string) { return this.endpoints.detail(req.user.id, id); }

  @Post(':id/rotate-secret')
  @HttpCode(200)
  rotate(@Req() req: DashboardRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.endpoints.rotate(req.user.id, id);
  }

  @Post(':id/replay-failed')
  @HttpCode(202)
  bulkReplay(@Req() req: DashboardRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.endpoints.bulkReplay(req.user.id, id);
  }

  @Patch(':id')
  update(@Req() req: DashboardRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateEndpointDto) {
    return this.endpoints.update(req.user.id, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Req() req: DashboardRequest, @Param('id', ParseUUIDPipe) id: string) { return this.endpoints.remove(req.user.id, id); }
}
