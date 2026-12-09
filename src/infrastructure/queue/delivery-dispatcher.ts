import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { Queue, Worker } from 'bullmq';
import { DeliveryStore } from '../delivery-engine/delivery-store';
import { WebhookSender } from '../delivery-engine/webhook-sender';

export function heartbeatKey(prefix = 'bull') { return prefix + ':hookrelay:worker:heartbeat'; }
const queueName = 'hookrelay-deliveries';
type DeliveryJob = { deliveryId: string };

@Injectable()
export class DeliveryDispatcher implements OnModuleDestroy {
  private readonly logger = new Logger(DeliveryDispatcher.name);
  private queue?: Queue<DeliveryJob>;
  private worker?: Worker<DeliveryJob>;
  private timer?: NodeJS.Timeout;
  private sweep?: Promise<void>;
  private stopping = false;
  private probe?: Promise<void>;

  constructor(
    @Inject(ConfigService) private readonly config: ConfigService,
    @Inject(DeliveryStore) private readonly store: DeliveryStore,
    @Inject(WebhookSender) private readonly sender: WebhookSender,
  ) {}

  start(): void {
    if (this.worker) return;
    const url = this.config.getOrThrow<string>('REDIS_URL');
    const prefix = this.config.get<string>('QUEUE_PREFIX') ?? 'bull';
    const queue = new Queue<DeliveryJob>(queueName, {
      prefix, connection: { url, maxRetriesPerRequest: 1 },
      defaultJobOptions: { removeOnComplete: true, removeOnFail: true },
    });
    this.queue = queue;
    queue.on('error', () => this.logger.warn('Delivery queue connection error'));
    const worker = new Worker<DeliveryJob>(queueName, async ({ data }) => {
      const claim = await this.store.claim(data.deliveryId);
      if (!claim) return;
      const { id, eventId, endpointId, attemptNumber } = claim;
      const result = await this.sender.send({ ...claim, deliveryId: id });
      await this.store.finish(id, attemptNumber, result);
      this.logger.log({ message: 'Processed delivery attempt', deliveryId: id, eventId, endpointId, attemptNumber,
        statusCode: result.statusCode });
    }, { prefix, connection: { url }, concurrency: 8, autorun: false });
    this.worker = worker;
    worker.on('error', () => this.logger.warn('Delivery worker connection error'));
    worker.on('failed', job => this.logger.warn({ message: 'Delivery job failed', deliveryId: job?.id }));

    const poll = () => {
      if (this.stopping) return;
      this.sweep = this.enqueueDue(queue).catch(() => this.logger.warn('Could not schedule due deliveries'))
        .finally(() => {
          if (!this.stopping) this.timer = setTimeout(poll, 1000);
        });
    };
    void Promise.all([queue.waitUntilReady(), worker.waitUntilReady()]).then(async () => {
      if (this.stopping) return;
      poll();
      await worker.run();
    }).catch(() => this.logger.warn('Delivery worker stopped'));
  }

  private async enqueueDue(queue: Queue<DeliveryJob>): Promise<void> {
    const ids = await this.store.dueIds();
    if (this.stopping || !this.worker?.isRunning()) return;
    const redis = await queue.getBackend().client;
    await redis.set(heartbeatKey(queue.opts.prefix), String(Date.now()), { EX: 15 });
    if (!this.probe) {
      this.probe = this.probeEndpoint().catch(() => this.logger.warn('Endpoint probe failed'))
        .finally(() => { this.probe = undefined; });
    }
    if (!ids.length) return;
    await queue.addBulk(ids.map(deliveryId => ({
      name: 'deliver', data: { deliveryId }, opts: { jobId: deliveryId },
    })));
  }

  private async probeEndpoint() {
    const probe = await this.store.claimProbe();
    if (!probe || this.stopping) return;
    const deliveryId = randomUUID();
    const result = await this.sender.send({ ...probe, deliveryId,
      body: JSON.stringify({ id: deliveryId, type: 'hookrelay.probe', createdAt: new Date(), payload: {} }) });
    if (!result.error) await this.store.resumeProbe(probe.id, probe.url, probe.lease);
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    clearTimeout(this.timer);
    await this.queue?.close();
    await this.sweep;
    await this.worker?.close();
    await this.probe;
  }
}
