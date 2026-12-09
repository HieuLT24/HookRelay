// Development receiver only. Production receivers must deduplicate in durable storage.
const { createServer } = require('node:http');
const { createHmac, timingSafeEqual } = require('node:crypto');

function verify(secret, headers, bytes, now = Date.now()) {
  const id = headers['x-webhook-id'];
  const timestamp = headers['x-webhook-timestamp'];
  const signatures = headers['x-webhook-signature'];
  if (!id || !/^\d+$/.test(timestamp) || Math.abs(now / 1000 - Number(timestamp)) > 300 || typeof signatures !== 'string') return false;
  const digest = createHmac('sha256', secret).update(id + '.' + timestamp + '.').update(bytes).digest();
  return signatures.split(',').some(s => /^v1=[0-9a-f]{64}$/.test(s) && timingSafeEqual(digest, Buffer.from(s.slice(3), 'hex')));
}

function receiver(secret, onReceipt = () => {}) {
  if (!secret) throw Error('SIGNING_SECRET required');
  const seen = new Set();
  const tried = new Set();
  return createServer(async (req, res) => {
    if (req.method !== 'POST') return res.writeHead(405).end();
    const parts = [];
    let size = 0;
    try {
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 300000) return res.writeHead(413).end();
        parts.push(chunk);
      }
      if (!verify(secret, req.headers, Buffer.concat(parts))) return res.writeHead(401).end();
      const id = req.headers['x-webhook-id'];
      onReceipt(id);
      if (seen.has(id)) return res.writeHead(204).end();
      if (req.url === '/timeout') return; // Sender deadline closes the socket.
      if (req.url === '/fail' || (req.url === '/flaky' && !tried.has(id))) {
        tried.add(id);
        return res.writeHead(503, { 'Retry-After': '2' }).end('Receiver temporarily unavailable');
      }
      if (!['/ok', '/flaky'].includes(req.url)) return res.writeHead(404).end();
      seen.add(id);
      res.writeHead(204).end();
    } catch { res.destroy(); }
  });
}

module.exports = { receiver, verify };
if (require.main === module) receiver(process.env.SIGNING_SECRET).listen(Number(process.env.PORT || 4000), '0.0.0.0');
