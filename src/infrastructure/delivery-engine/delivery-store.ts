import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DeliveryStatus, EndpointStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

const dbNow = Prisma.sql`(CURRENT_TIMESTAMP AT TIME ZONE 'UTC')`;
const due = Prisma.sql`(
  (d.status IN ('PENDING', 'RETRYING') AND d.next_attempt_at <= ${dbNow}) OR
  (d.status = 'IN_FLIGHT' AND d.locked_until <= ${dbNow})
)`;

interface Candidate {
  id: string;
  status: DeliveryStatus;
  attemptCount: number;
  cycleStart: number;
  eventId: string;
  type: string;
  payload: Prisma.JsonValue;
  createdAt: Date;
  endpointId: string;
  endpointStatus: EndpointStatus;
  unavailable: boolean;
  url: string;
  signingSecret: string;
  previousSecret: string | null;
  now: Date;
}

@Injectable()
export class DeliveryStore {
  private readonly maxAttempts: number;
  private readonly leaseMs: number;
  private readonly concurrency: number;
  private readonly perSecond: number;
  private readonly breakerFailures: number;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ConfigService) config: ConfigService,
  ) {
    this.maxAttempts = 1 + Number(config.getOrThrow('WEBHOOK_MAX_RETRIES'));
    this.concurrency = Number(config.get('ENDPOINT_CONCURRENCY') ?? 0);
    this.perSecond = Number(config.get('ENDPOINT_PER_SECOND') ?? 0);
    this.breakerFailures = Number(config.get('BREAKER_FAILURES') ?? 0);
    // Leave time after the bounded send to persist its result.
    this.leaseMs = Number(config.getOrThrow('WEBHOOK_TIMEOUT_MS')) + 30_000;
  }

  async dueIds(): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT d.id FROM deliveries d JOIN endpoints e ON e.id = d.endpoint_id
      WHERE ${due} AND (e.status <> 'PAUSED' OR e.deleted_at IS NOT NULL OR d.status = 'IN_FLIGHT')
        AND (e.next_send_at IS NULL OR e.next_send_at <= ${dbNow} OR d.status = 'IN_FLIGHT')
        AND (${this.concurrency} = 0 OR d.status = 'IN_FLIGHT' OR (
          SELECT count(*) FROM deliveries active WHERE active.endpoint_id = e.id AND active.status = 'IN_FLIGHT'
          AND active.locked_until > ${dbNow}
        ) < ${this.concurrency})
      ORDER BY d.next_attempt_at, d.id LIMIT 100
    `;
    return rows.map(({ id }) => id);
  }

  async claim(id: string) {
    return this.prisma.$transaction(async (tx) => {
      // Duplicate queue jobs may race. Lock only this delivery, never across HTTP I/O.
      const [row] = await tx.$queryRaw<Candidate[]>`
        SELECT d.id, d.status, d.attempt_count AS "attemptCount", d.cycle_start AS "cycleStart", ev.id AS "eventId",
               ev.type, ev.payload, ev.created_at AS "createdAt", e.id AS "endpointId",
               e.status AS "endpointStatus", e.url, e.signing_secret AS "signingSecret",
               CASE WHEN e.previous_until > ${dbNow} THEN e.previous_secret END AS "previousSecret",
               (e.deleted_at IS NOT NULL OR e.status = 'DISABLED' OR e.user_id <> ev.user_id) AS unavailable,
               ${dbNow} AS now
        FROM deliveries d JOIN endpoints e ON e.id = d.endpoint_id JOIN events ev ON ev.id = d.event_id
        WHERE d.id = ${id}::uuid AND ${due}
        FOR UPDATE OF d SKIP LOCKED
      `;
      if (!row) return null;

      if (row.status === 'IN_FLIGHT') {
        await tx.deliveryAttempt.update({
          where: { deliveryId_attemptNumber: { deliveryId: id, attemptNumber: row.attemptCount } },
          data: { error: 'lease_expired' },
        });
      }
      if (row.unavailable || row.attemptCount - row.cycleStart >= this.maxAttempts) {
        const lastError = row.unavailable ? 'endpoint_unavailable'
          : row.status === 'IN_FLIGHT' ? 'lease_expired' : 'attempts_exhausted';
        await tx.delivery.update({
          where: { id }, data: { status: 'FAILED', lockedUntil: null, lastError, lastStatusCode: null },
        });
        return null;
      }
      if (row.endpointStatus === 'PAUSED') {
        if (row.status === 'IN_FLIGHT') {
          await tx.delivery.update({ where: { id }, data: {
            status: 'RETRYING', lockedUntil: null, nextAttemptAt: row.now, lastError: 'lease_expired', lastStatusCode: null,
          } });
        }
        return null;
      }

      if (this.concurrency || this.perSecond) {
        const locked = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM endpoints WHERE id = ${row.endpointId}::uuid AND deleted_at IS NULL AND status = 'ACTIVE'
            AND (next_send_at IS NULL OR next_send_at <= ${dbNow}) FOR UPDATE SKIP LOCKED
        `;
        if (!locked.length) return null;
        if (this.concurrency) {
          const active = await tx.delivery.count({ where: { endpointId: row.endpointId, status: 'IN_FLIGHT', lockedUntil: { gt: row.now } } });
          if (active >= this.concurrency) return null;
        }
        if (this.perSecond) await tx.endpoint.update({ where: { id: row.endpointId },
          data: { nextSendAt: new Date(+row.now + Math.ceil(1000 / this.perSecond)) } });
      }

      const attemptNumber = row.attemptCount + 1;
      await tx.delivery.update({ where: { id }, data: {
        status: 'IN_FLIGHT', attemptCount: attemptNumber, lockedUntil: new Date(row.now.getTime() + this.leaseMs),
        attempts: { create: { attemptNumber, startedAt: row.now } },
      } });
      return {
        id, eventId: row.eventId, endpointId: row.endpointId, attemptNumber, url: row.url, signingSecret: row.signingSecret, previousSecret: row.previousSecret,
        body: JSON.stringify({ id: row.eventId, type: row.type, payload: row.payload, createdAt: row.createdAt }),
      };
    });
  }

  async claimProbe() {
    const [probe] = await this.prisma.$queryRaw<{
      id: string; url: string; signingSecret: string; previousSecret: string | null; lease: Date;
    }[]>`
      UPDATE endpoints SET next_probe_at = ${dbNow} + ${this.leaseMs + 60000} * interval '1 millisecond'
      WHERE id = (SELECT id FROM endpoints WHERE status = 'PAUSED' AND deleted_at IS NULL AND next_probe_at <= ${dbNow}
        ORDER BY next_probe_at LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING id, url, signing_secret AS "signingSecret", next_probe_at AS lease,
        CASE WHEN previous_until > ${dbNow} THEN previous_secret END AS "previousSecret"
    `;
    return probe;
  }

  async resumeProbe(id: string, url: string, lease: Date) {
    await this.prisma.endpoint.updateMany({ where: { id, url, deletedAt: null, status: 'PAUSED', nextProbeAt: lease },
      data: { status: 'ACTIVE', consecutiveFailures: 0, nextProbeAt: null, pausedAt: null } });
  }

  async finish(id: string, attemptNumber: number, result: { statusCode: number | null; error: string | null; retryAfterMs?: number; responseSnippet?: string }): Promise<void> {
    const { statusCode, error } = result;
    await this.prisma.$transaction(async (tx) => {
      // The attempt number fences an old worker whose claim has already been recovered.
      const [current] = await tx.$queryRaw<{ now: Date; startedAt: Date; cycleStart: number; endpointId: string }[]>`
        SELECT d.endpoint_id AS "endpointId", ${dbNow} AS now, a.started_at AS "startedAt", d.cycle_start AS "cycleStart" FROM deliveries d
        JOIN delivery_attempts a ON a.delivery_id = d.id AND a.attempt_number = d.attempt_count
        WHERE d.id = ${id}::uuid AND d.status = 'IN_FLIGHT' AND d.attempt_count = ${attemptNumber}
        FOR UPDATE OF d
      `;
      if (!current) return;

      const success = error === null && statusCode !== null && statusCode >= 200 && statusCode < 300;
      if (this.breakerFailures) {
        if (success) await tx.endpoint.updateMany({ where: { id: current.endpointId, status: 'ACTIVE' }, data: { consecutiveFailures: 0 } });
        else await tx.$executeRaw`
          UPDATE endpoints SET consecutive_failures = consecutive_failures + 1,
            status = CASE WHEN consecutive_failures + 1 >= ${this.breakerFailures} THEN 'PAUSED'::"EndpointStatus" ELSE status END,
            next_probe_at = CASE WHEN consecutive_failures + 1 >= ${this.breakerFailures} THEN ${dbNow} + interval '1 minute' END
          WHERE id = ${current.endpointId}::uuid AND status = 'ACTIVE' AND deleted_at IS NULL
        `;
      }
      const lastError = success ? null : error ?? 'http_error';
      const cycleAttempt = attemptNumber - current.cycleStart;
      const status = success ? 'SUCCEEDED' : cycleAttempt < this.maxAttempts ? 'RETRYING' : 'FAILED';
      const backoff = Math.min(3_600_000, 1_000 * 2 ** (cycleAttempt - 1));
      const delayMs = Math.max(result.retryAfterMs ?? 0, Math.round(backoff * (0.8 + Math.random() * 0.4)));
      const durationMs = Math.min(2_147_483_647, Math.max(0, current.now.getTime() - current.startedAt.getTime()));
      await tx.delivery.update({ where: { id }, data: {
        status, lockedUntil: null, lastStatusCode: statusCode, lastError, succeededAt: success ? current.now : null,
        nextAttemptAt: status === 'RETRYING' ? new Date(current.now.getTime() + delayMs) : undefined,
        attempts: { update: {
          where: { deliveryId_attemptNumber: { deliveryId: id, attemptNumber } },
          data: { statusCode, error: lastError, durationMs, responseSnippet: result.responseSnippet },
        } },
      } });
    });
  }
}
