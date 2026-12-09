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
  deliveryId: string;
  body: string;
}

interface SendResult {
  statusCode: number | null;
  error: string | null;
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
      const signature = createHmac('sha256', input.signingSecret)
        .update(input.deliveryId + '.' + timestamp + '.').update(input.body).digest('hex');
      const transport = url.protocol === 'https:' ? https : http;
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
            'X-Webhook-Signature': 'v1=' + signature,
          },
        }, (response) => {
          // The status line is the receipt. Never follow redirects or buffer a body.
          resolve(response.statusCode!);
          response.destroy();
        });
        request.once('upgrade', (response, socket) => {
          socket.destroy();
          resolve(response.statusCode!);
        });
        request.once('error', reject);
        request.end(input.body);
      });
      return { statusCode, error: statusCode >= 200 && statusCode < 300 ? null : 'Receiver returned HTTP ' + statusCode };
    } catch {
      return { statusCode: null, error: signal.aborted ? 'Webhook timed out' : 'Webhook request failed' };
    }
  }
}
