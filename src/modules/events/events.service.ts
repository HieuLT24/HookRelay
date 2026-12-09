import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateEventDto, ListEventsDto } from './events.dto';
import { requestHash } from './request-hash';

@Injectable()
export class EventsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string, { page, limit, from, to, type }: ListEventsDto) {
    const gte = from ? new Date(from) : undefined;
    const lte = to ? new Date(to) : undefined;
    if ((gte && !Number.isFinite(+gte)) || (lte && !Number.isFinite(+lte)) || (gte && lte && gte > lte)) {
      throw new BadRequestException('Invalid creation time range');
    }
    const where = { userId, type, createdAt: { gte, lte } };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.event.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * limit,
        take: limit, select: { id: true, type: true, createdAt: true } }),
      this.prisma.event.count({ where }),
    ], { isolationLevel: 'RepeatableRead' });
    return { items, total, page, limit };
  }

  async detail(userId: string, id: string) {
    const event = await this.prisma.event.findFirst({ where: { id, userId }, select: {
      id: true, type: true, payload: true, createdAt: true,
      deliveries: { where: { endpoint: { userId } }, orderBy: { id: 'asc' },
        select: { id: true, endpointId: true, status: true, attemptCount: true } },
    } });
    if (!event) throw new NotFoundException('Event not found');
    return event;
  }

  async ingest(userId: string, dto: CreateEventDto, idempotencyKey?: string): Promise<{ eventId: string }> {
    if (idempotencyKey !== undefined && !/^[\x21-\x7e]{1,255}$/.test(idempotencyKey)) {
      throw new BadRequestException('Idempotency-Key must contain 1–255 visible ASCII characters');
    }
    const hash = requestHash(dto.type, dto.payload);
    if (idempotencyKey !== undefined) {
      const existing = await this.prisma.event.findUnique({ where: { userId_idempotencyKey: { userId, idempotencyKey } } });
      if (existing) return this.reuse(existing, hash);
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        const event = await tx.event.create({
          data: { userId, type: dto.type, payload: dto.payload as Prisma.InputJsonObject, idempotencyKey, requestHash: hash },
        });
        const endpoints = await tx.endpoint.findMany({
          where: { userId, deletedAt: null, OR: [{ status: 'ACTIVE' }, { status: 'PAUSED', nextProbeAt: { not: null } }], eventTypes: { hasSome: [dto.type, '*'] } },
          select: { id: true },
        });
        if (endpoints.length) {
          await tx.delivery.createMany({ data: endpoints.map(({ id }) => ({ eventId: event.id, endpointId: id })) });
        }
        return { eventId: event.id };
      });
    } catch (error) {
      if (idempotencyKey !== undefined && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const winner = await this.prisma.event.findUnique({ where: { userId_idempotencyKey: { userId, idempotencyKey } } });
        if (winner) return this.reuse(winner, hash);
      }
      throw error;
    }
  }

  private reuse(event: { id: string; requestHash: string | null }, hash: string): { eventId: string } {
    if (event.requestHash !== hash) throw new ConflictException('Idempotency-Key already used with different content');
    return { eventId: event.id };
  }
}
