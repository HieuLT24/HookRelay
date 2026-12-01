import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateEventDto } from './events.dto';
import { requestHash } from './request-hash';

@Injectable()
export class EventsService {
  constructor(private readonly prisma: PrismaService) {}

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
          where: { userId, deletedAt: null, status: 'ACTIVE', eventTypes: { hasSome: [dto.type, '*'] } },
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
