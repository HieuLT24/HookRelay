import { ConflictException, HttpException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateApiKeyDto } from './api-keys.dto';

const metadata = { id: true, name: true, prefix: true, revokedAt: true, createdAt: true } as const;

@Injectable()
export class ApiKeysService {
  constructor(private readonly prisma: PrismaService, private readonly config: ConfigService) {}

  async create(userId: string, dto: CreateApiKeyDto) {
    const key = `hr_live_${randomBytes(32).toString('hex')}`;
    return this.prisma.$transaction(async (tx) => {
      // Serialize key creation per tenant, including the active-key count.
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
      const count = await tx.apiKey.count({ where: { userId, revokedAt: null } });
      if (count >= 10) throw new ConflictException('Maximum of 10 active API keys');
      const record = await tx.apiKey.create({
        data: { userId, name: dto.name, prefix: key.slice(0, 16), keyHash: this.hash(key) },
        select: metadata,
      });
      return { ...record, key };
    });
  }

  list(userId: string) {
    return this.prisma.apiKey.findMany({ where: { userId }, select: metadata, orderBy: { createdAt: 'desc' } });
  }

  async revoke(userId: string, id: string): Promise<void> {
    const result = await this.prisma.apiKey.updateMany({ where: { id, userId, revokedAt: null }, data: { revokedAt: new Date() } });
    if (!result.count) throw new NotFoundException('API key not found');
  }

  async authenticate(key: string): Promise<{ id: string; apiKeyId: string }> {
    if (!/^hr_live_[a-f0-9]{64}$/.test(key)) throw new UnauthorizedException('Invalid API key');
    const record = await this.prisma.apiKey.findFirst({
      where: { keyHash: this.hash(key), revokedAt: null }, select: { id: true, userId: true },
    });
    if (!record) throw new UnauthorizedException('Invalid API key');
    const limit = this.config.get<number>('INGEST_PER_SECOND') ?? 0;
    if (limit) {
      const admitted = await this.prisma.$executeRaw`
        UPDATE api_keys SET rate_window = date_trunc('second', now() AT TIME ZONE 'UTC'),
          rate_count = CASE WHEN rate_window = date_trunc('second', now() AT TIME ZONE 'UTC') THEN rate_count + 1 ELSE 1 END
        WHERE id = ${record.id}::uuid AND revoked_at IS NULL AND
          (rate_window IS DISTINCT FROM date_trunc('second', now() AT TIME ZONE 'UTC') OR rate_count < ${limit})
      `;
      if (!admitted) throw new HttpException('Producer rate limit exceeded', 429);
    }
    return { id: record.userId, apiKeyId: record.id };
  }

  private hash(key: string): string {
    return createHash('sha256').update(key).digest('hex');
  }
}
