import { ConfigService } from '@nestjs/config';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { AddressInfo } from 'node:net';
import { WebhookSender } from '../src/infrastructure/delivery-engine/webhook-sender';
import { EndpointUrlValidationService } from '../src/modules/endpoints/endpoint-url-validation.service';

describe('webhook sender', () => {
  const server = createServer();
  const config = new ConfigService({ WEBHOOK_TIMEOUT_MS: 2000 });
  const validator = new EndpointUrlValidationService(config);
  const sender = new WebhookSender(validator, config);
  const input = { url: 'https://receiver.invalid/hook', signingSecret: 'receiver-secret', deliveryId: 'delivery-1', body: '{"note":"café"}' };
  let pinnedUrl: string;

  beforeAll(async () => {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    pinnedUrl = 'http://receiver.invalid:' + (server.address() as AddressInfo).port + '/hook?q=1';
  });
  beforeEach(() => {
    // Inject a checked destination so tests exercise the real socket without external DNS or network.
    jest.spyOn(validator, 'validate').mockResolvedValue({ url: pinnedUrl, addresses: [{ address: '127.0.0.1', family: 4 }] });
  });
  afterEach(() => { jest.restoreAllMocks(); server.removeAllListeners('request'); });
  afterAll(async () => {
    validator.onModuleDestroy();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('pins the connection while signing the exact UTF-8 bytes and preserving Host and path', async () => {
    let rawBody = Buffer.alloc(0);
    const incoming = once(server, 'request');
    server.once('request', (req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        rawBody = Buffer.concat(chunks);
        res.writeHead(204).end();
      });
    });
    await expect(sender.send(input)).resolves.toEqual({ statusCode: 204, error: null });
    const [req] = await incoming;
    expect(validator.validate).toHaveBeenCalledWith(input.url);
    expect(req.method).toBe('POST');
    expect(req.url).toBe('/hook?q=1');
    expect(req.headers.host).toBe(new URL(pinnedUrl).host);
    expect(rawBody).toEqual(Buffer.from(input.body));
    const timestamp = req.headers['x-webhook-timestamp'];
    expect(timestamp).toMatch(/^\d+$/);
    const digest = createHmac('sha256', input.signingSecret)
      .update(req.headers['x-webhook-id'] + '.' + timestamp + '.').update(rawBody).digest('hex');
    expect(req.headers['x-webhook-signature']).toBe('v1=' + digest);
    expect(req.headers['x-webhook-id']).toBe(input.deliveryId);
  });

  it('allows a receiver using either rotation secret and rejects tampered or stale messages', async () => {
    const { verify } = require('../tools/mock-receiver/server.cjs');
    server.once('request', (req, res) => {
      const bytes = Buffer.from(input.body);
      const matches = verify('old-secret', req.headers, bytes) && verify(input.signingSecret, req.headers, bytes)
        && !verify('wrong-secret', req.headers, bytes) && !verify(input.signingSecret, req.headers, Buffer.from('changed'))
        && !verify(input.signingSecret, req.headers, bytes, Date.now() + 310000);
      res.writeHead(matches ? 200 : 401).end();
    });
    await expect(sender.send({ ...input, previousSecret: 'old-secret' })).resolves.toMatchObject({statusCode: 200});
  });

  it('does not follow a redirect or wait for its response body', async () => {
    const handler = jest.fn((_req, res) => {
      res.writeHead(302, { Location: pinnedUrl });
      res.flushHeaders();
    });
    server.on('request', handler);
    await expect(sender.send(input)).resolves.toEqual({ statusCode: 302, error: 'Receiver returned HTTP 302' });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('fails closed when revalidation fails and does not expose error details', async () => {
    jest.spyOn(validator, 'validate').mockRejectedValue(new Error(input.url));
    await expect(sender.send(input)).resolves.toEqual({ statusCode: null, error: 'Webhook request failed' });
  });

  it('returns a bounded diagnostic and Retry-After without buffering the full response', async () => {
    server.once('request', (_req, res) => res.writeHead(429, { 'Retry-After': '7' }).end('x'.repeat(4000)));
    await expect(sender.send(input)).resolves.toMatchObject({ statusCode: 429, retryAfterMs: 7000, responseSnippet: 'x'.repeat(2048) });
  });

  it('bounds a receiver that never sends headers', async () => {
    const shortTimeout = new WebhookSender(validator, new ConfigService({ WEBHOOK_TIMEOUT_MS: 50 }));
    await expect(shortTimeout.send(input)).resolves.toEqual({ statusCode: null, error: 'Webhook timed out' });
  });
});
