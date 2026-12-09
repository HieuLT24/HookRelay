import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ListDeliveriesDto } from './deliveries.dto';

const summaryFields = {
  id: true, eventId: true, endpointId: true, status: true, attemptCount: true, createdAt: true,
  lastStatusCode: true, lastError: true, nextAttemptAt: true,
  event: { select: { type: true } }, endpoint: { select: { url: true } },
} as const;

function summary({ event, endpoint, ...delivery }: Prisma.DeliveryGetPayload<{ select: typeof summaryFields }>) {
  return {
    ...delivery, eventType: event.type, endpointUrl: endpoint.url,
    nextAttemptAt: delivery.status === 'RETRYING' ? delivery.nextAttemptAt : null,
  };
}

function ownedBy(userId: string): Prisma.DeliveryWhereInput {
  return { event: { userId }, endpoint: { userId } };
}

@Injectable()
export class DeliveriesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string, filters: ListDeliveriesDto) {
    const { page, limit, endpointId, status } = filters;
    const from = filters.from ? new Date(filters.from) : undefined;
    const to = filters.to ? new Date(filters.to) : undefined;
    if ((from && isNaN(from.getTime())) || (to && isNaN(to.getTime()))) {
      throw new BadRequestException('Invalid date range');
    }
    if (from && to && from > to) throw new BadRequestException('from must not be after to');

    const where: Prisma.DeliveryWhereInput = {
      ...ownedBy(userId), endpointId, status, createdAt: { gte: from, lte: to },
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.delivery.findMany({
        where, select: summaryFields, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit, take: limit,
      }),
      this.prisma.delivery.count({ where }),
    ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    return { items: rows.map(summary), total, page, limit };
  }

  async replay(userId: string, id: string) {
    const changed = await this.prisma.$executeRaw`
      UPDATE deliveries d SET status = 'PENDING', cycle_start = attempt_count,
        next_attempt_at = (now() AT TIME ZONE 'UTC'), locked_until = NULL, last_error = NULL, last_status_code = NULL
      FROM events ev, endpoints ep WHERE d.id = ${id}::uuid AND d.status = 'FAILED'
        AND ev.id = d.event_id AND ep.id = d.endpoint_id AND ep.user_id = ev.user_id
        AND ev.user_id = ${userId}::uuid AND ep.status = 'ACTIVE' AND ep.deleted_at IS NULL
    `;
    if (!changed) {
      const exists = await this.prisma.delivery.count({ where: { ...ownedBy(userId), id } });
      if (!exists) throw new NotFoundException('Delivery not found');
      throw new ConflictException('Replay requires a failed delivery and an active endpoint');
    }
    return { deliveryId: id };
  }

  async detail(userId: string, id: string) {
    const [row] = await this.prisma.$transaction([
      this.prisma.delivery.findFirst({
        where: { ...ownedBy(userId), id },
        select: {
          ...summaryFields, event: { select: { id: true, type: true, payload: true, createdAt: true } },
          attempts: {
            orderBy: { attemptNumber: 'asc' },
            select: { attemptNumber: true, startedAt: true, durationMs: true, statusCode: true, error: true },
          },
        },
      }),
    ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    if (!row) throw new NotFoundException('Delivery not found');
    const { attempts, ...delivery } = row;
    return { ...summary(delivery), event: row.event, attempts };
  }
}
