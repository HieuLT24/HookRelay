import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import * as http from 'node:http';
import * as https from 'node:https';
import { EndpointUrlValidationService } from '../../modules/endpoints/endpoint-url-validation.service';

interface Webhook {
  url: string;
  signingSecret: string;
  previousSecret?: string | null;
  deliveryId: string;
  body: string;
}

interface SendResult {
  retryAfterMs?: number;
  responseSnippet?: string;
  statusCode: number | null;
  error: string | null;
}

function retryDelay(value?: string): number | undefined {
  if (!value) return;
  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  if (Number.isFinite(ms) && ms >= 0) return Math.min(ms, 86_400_000);
}

@Injectable()
export class WebhookSender {
  constructor(
    @Inject(EndpointUrlValidationService) private readonly validator: EndpointUrlValidationService,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  async send(input: Webhook): Promise<SendResult> {
    const signal = AbortSignal.timeout(this.config.getOrThrow<number>('WEBHOOK_TIMEOUT_MS'));
    try {
      // The deadline includes DNS, not just time spent on the socket.
      const destination = await Promise.race([
        this.validator.validate(input.url),
        once(signal, 'abort').then((): never => { throw signal.reason; }),
      ]);
      const [pinned] = destination.addresses;
      const url = new URL(destination.url);
      const timestamp = String(Math.floor(Date.now() / 1000));
      const secrets = input.previousSecret ? [input.signingSecret, input.previousSecret] : [input.signingSecret];
      const signature = secrets.map(secret => 'v1=' + createHmac('sha256', secret)
        .update(input.deliveryId + '.' + timestamp + '.').update(input.body).digest('hex')).join(',');
      const transport = url.protocol === 'https:' ? https : http;
      const details: Pick<SendResult, 'retryAfterMs' | 'responseSnippet'> = {};
      const statusCode = await new Promise<number>((resolve, reject) => {
        const request = transport.request(url, {
          method: 'POST',
          signal,
          agent: false,
          // Keep the original hostname for Host, SNI and certificate verification,
          // but do not let the connection perform a second DNS lookup.
          family: pinned.family,
          lookup: (_host, _options, callback) => callback(null, pinned.address, pinned.family),
          maxHeaderSize: 16 * 1024,
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(input.body),
            'X-Webhook-Id': input.deliveryId,
            'X-Webhook-Timestamp': timestamp,
            'X-Webhook-Signature': signature,
          },
        }, (response) => {
          const status = response.statusCode!;
          const delay = retryDelay(response.headers['retry-after']);
          if (delay !== undefined) details.retryAfterMs = delay;
          // A status is already a receipt. Only sample error responses for diagnostics.
          if (status < 400) {
            resolve(status);
            response.destroy();
            return;
          }
          const chunks: Buffer[] = [];
          let size = 0;
          const finish = () => {
            if (size) details.responseSnippet = Buffer.concat(chunks).toString('utf8').replaceAll('\0', '');
            resolve(status);
          };
          response.on('data', (chunk: Buffer) => {
            const part = chunk.subarray(0, 2048 - size);
            chunks.push(part);
            size += part.length;
            if (size >= 2048) { finish(); response.destroy(); }
          });
          response.once('end', finish);
          response.once('error', finish);
          response.once('close', finish);
        });
        request.once('upgrade', (response, socket) => {
          socket.destroy();
          resolve(response.statusCode!);
        });
        request.once('error', reject);
        request.end(input.body);
      });
      return { ...details, statusCode, error: statusCode >= 200 && statusCode < 300 ? null : 'Receiver returned HTTP ' + statusCode };
    } catch {
      return { statusCode: null, error: signal.aborted ? 'Webhook timed out' : 'Webhook request failed' };
    }
  }
}
