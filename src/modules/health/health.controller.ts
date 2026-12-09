import { Controller, Get, OnModuleDestroy, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { PrismaService } from '../../prisma/prisma.service';
import { heartbeatKey } from '../../infrastructure/queue/delivery-dispatcher';

@Controller('health')
export class HealthController implements OnModuleDestroy {
  private redis?: Redis;
  constructor(private readonly prisma: PrismaService, private readonly config: ConfigService) {}

  private connection() {
    // Only health probes open a connection; ingestion still works without Redis.
    if (!this.redis) {
      this.redis = new Redis(this.config.getOrThrow<string>('REDIS_URL'), {
        connectTimeout: 1200, commandTimeout: 1500, maxRetriesPerRequest: 1,
      });
      this.redis.on('error', () => { /* reported via 503, without connection details */ });
    }
    return this.redis;
  }

  @Get()
  async health() {
    const [db, redis] = await Promise.allSettled([this.prisma.$queryRaw`SELECT 1`, this.connection().ping()]);
    const result = { database: db.status === 'fulfilled', redis: redis.status === 'fulfilled' };
    if (!result.database || !result.redis) throw new ServiceUnavailableException(result);
    return result;
  }

  @Get('worker')
  async worker() {
    const last = await this.connection().get(heartbeatKey(this.config.get<string>('QUEUE_PREFIX'))).catch(() => null);
    if (!last) throw new ServiceUnavailableException('No recent worker heartbeat');
    return { lastHeartbeat: new Date(Number(last)).toISOString() };
  }

  onModuleDestroy() { this.redis?.disconnect(); }
}
