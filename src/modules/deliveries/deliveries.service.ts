import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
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
