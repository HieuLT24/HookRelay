import { Injectable, NotFoundException } from '@nestjs/common';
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
    const result = await this.prisma.endpoint.updateMany({ where: { id, userId, deletedAt: null }, data: { ...dto, url } });
    if (!result.count) throw new NotFoundException('Endpoint not found');
    return this.detail(userId, id);
  }

  async remove(userId: string, id: string): Promise<void> {
    const result = await this.prisma.endpoint.updateMany({
      where: { id, userId, deletedAt: null }, data: { deletedAt: new Date() },
    });
    if (!result.count) throw new NotFoundException('Endpoint not found');
  }
}
