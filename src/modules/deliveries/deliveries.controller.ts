import { Controller, Get, HttpCode, Post, Param, ParseUUIDPipe, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiNotFoundResponse, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { Request } from 'express';
import { AuthenticatedUser } from '../auth/auth.types';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ListDeliveriesDto } from './deliveries.dto';
import { DeliveriesService } from './deliveries.service';

type DashboardRequest = Request & { user: AuthenticatedUser };

@ApiTags('Deliveries')
@ApiBearerAuth()
@ApiBadRequestResponse({ description: 'Invalid delivery ID or filters' })
@ApiUnauthorizedResponse({ description: 'JWT required' })
@UseGuards(JwtAuthGuard)
@Controller('deliveries')
export class DeliveriesController {
  constructor(private readonly deliveries: DeliveriesService) {}

  @Get()
  list(@Req() req: DashboardRequest, @Query() filters: ListDeliveriesDto) {
    return this.deliveries.list(req.user.id, filters);
  }

  @Post(':id/replay')
  @HttpCode(202)
  replay(@Req() req: DashboardRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.deliveries.replay(req.user.id, id);
  }

  @Get(':id')
  @ApiNotFoundResponse({ description: 'Delivery not found or inaccessible' })
  detail(@Req() req: DashboardRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.deliveries.detail(req.user.id, id);
  }
}
