import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { EndpointUrlValidationService } from './endpoint-url-validation.service';
import { CreateEndpointDto, UpdateEndpointDto } from './endpoints.dto';

const configFields = {
  id: true, url: true, description: true, eventTypes: true, status: true, createdAt: true, updatedAt: true,
} as const;
const detailFields = { ...configFields, signingSecret: true } as const;

@Injectable()
export class EndpointsService {
  constructor(private readonly prisma: PrismaService, private readonly urls: EndpointUrlValidationService) {}

  async create(userId: string, dto: CreateEndpointDto) {
    const destination = await this.urls.validate(dto.url);
    return this.prisma.endpoint.create({
      data: { ...dto, url: destination.url, userId, signingSecret: `whsec_${randomBytes(32).toString('hex')}` },
      select: detailFields,
    });
  }

  async list(userId: string) {
    const endpoints = await this.prisma.endpoint.findMany({
      where: { userId, deletedAt: null }, select: configFields, orderBy: { createdAt: 'desc' },
    });
    return endpoints.map((endpoint) => ({ ...endpoint, signingSecret: '********' }));
  }

  async detail(userId: string, id: string) {
    const endpoint = await this.prisma.endpoint.findFirst({ where: { id, userId, deletedAt: null }, select: detailFields });
    if (!endpoint) throw new NotFoundException('Endpoint not found');
    return endpoint;
  }

  async update(userId: string, id: string, dto: UpdateEndpointDto) {
    await this.detail(userId, id);
    const url = dto.url === undefined ? undefined : (await this.urls.validate(dto.url)).url;
    const result = await this.prisma.endpoint.updateMany({ where: { id, userId, deletedAt: null }, data: { ...dto, url, ...(dto.status ? { nextProbeAt: null, pausedAt: null, consecutiveFailures: 0 } : {}) } });
    if (!result.count) throw new NotFoundException('Endpoint not found');
    return this.detail(userId, id);
  }

  async rotate(userId: string, id: string) {
    const secret = 'whsec_' + randomBytes(32).toString('hex');
    const [rotated] = await this.prisma.$queryRaw<{ signingSecret: string; previousValidUntil: Date }[]>`
      UPDATE endpoints SET previous_secret = signing_secret, signing_secret = ${secret},
        previous_until = (now() AT TIME ZONE 'UTC') + interval '24 hours', updated_at = now()
      WHERE id = ${id}::uuid AND user_id = ${userId}::uuid AND deleted_at IS NULL
        AND (previous_until IS NULL OR previous_until <= now() AT TIME ZONE 'UTC')
      RETURNING signing_secret AS "signingSecret", previous_until AS "previousValidUntil"
    `;
    if (!rotated) {
      await this.detail(userId, id);
      throw new ConflictException('Rotation already in progress');
    }
    return rotated;
  }

  async bulkReplay(userId: string, id: string) {
    const endpoint = await this.detail(userId, id);
    if (endpoint.status !== 'ACTIVE') throw new ConflictException('Endpoint is not active');
    const count = await this.prisma.$executeRaw`
      UPDATE deliveries d SET status = 'PENDING', cycle_start = attempt_count, next_attempt_at = now() AT TIME ZONE 'UTC',
        locked_until = NULL, last_error = NULL, last_status_code = NULL
      FROM events ev, endpoints ep WHERE ep.id = ${id}::uuid AND d.endpoint_id = ep.id AND ep.status = 'ACTIVE'
        AND ep.deleted_at IS NULL AND ep.user_id = ${userId}::uuid AND d.event_id = ev.id AND ev.user_id = ep.user_id
        AND d.status = 'FAILED'
    `;
    return { queued: count };
  }

  async remove(userId: string, id: string): Promise<void> {
    const result = await this.prisma.endpoint.updateMany({
      where: { id, userId, deletedAt: null }, data: { deletedAt: new Date() },
    });
    if (!result.count) throw new NotFoundException('Endpoint not found');
  }
}
