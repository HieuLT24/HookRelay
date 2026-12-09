# HookRelay

Reliable webhook delivery platform built as a NestJS modular monolith.

The API handles JWT accounts, revocable producer keys, tenant-scoped endpoints
and idempotent event ingestion. The separate worker picks up committed deliveries,
sends signed webhooks and persists attempts and retries. Delivery is at-least-once,
not ordered: receivers should deduplicate by the stable `X-Webhook-Id`.

## Local setup

1. Install Node.js >=24.9 and dependencies with `npm install`.
2. Copy `.env.example` to `.env`, set a random JWT secret of at least 32 characters,
   and start infrastructure: `docker compose up -d postgres redis`.
3. Generate Prisma Client: `npm run prisma:generate`.
4. Apply committed migrations: `node node_modules/prisma/build/index.js migrate deploy`.
5. Build the API and worker: `npm run build`.
6. Run the API with `npm run start:dev`; run the worker with `npm run start:worker:dev`.

The API is served under `/api/v1`, with Swagger available at `/docs`.

## Accounts and ingestion

Register and login through `/auth/register` and `/auth/login`, then use the JWT
as `Authorization: Bearer <token>` for `/auth/me`, `/api-keys` and `/endpoints`.
API-key creation returns `{id, key, prefix, ...}`; save `key` immediately because
it is never returned again. At most 10 keys may remain active per tenant.

Create an endpoint with `{ "url": "https://your-public-receiver.example/hook",
"eventTypes": ["order.paid"] }`. `*` subscribes to all types. Endpoint lists mask
the signing secret; creation and authenticated detail reveal it. DELETE soft-deletes
an endpoint and preserves event/delivery history. URLs must resolve only to public
addresses; local HTTP opt-in does not bypass private-IP protection.

```http
POST /api/v1/events
Authorization: Bearer hr_live_<key>
Idempotency-Key: order-1042-paid
Content-Type: application/json

{"type":"order.paid","payload":{"orderId":1042,"amount":250000}}
```

Returns `202 {"eventId":"..."}` after event and eligible delivery rows commit.
Reusing a tenant's Idempotency-Key with equal type/payload returns the original ID; changed
content returns 409. JSON object key order is ignored, array order is preserved.
Without Idempotency-Key, each request creates an independent event. Idempotency keys contain
1–255 visible ASCII characters. Bodies are limited to 256 KiB and nesting to 64
levels. Ingestion does not connect to Redis. Both the API and the worker must be
running for a newly submitted event to reach its receiver.

## Delivery history

Use a dashboard JWT (not a producer key) for the following queries:

- `GET /api/v1/deliveries` returns `{items, total, page, limit}`, newest first.
  Optional filters: `endpointId`, `status`, and inclusive ISO timestamps
  `from` / `to` on the delivery's creation time. Pages start at 1; the default
  limit is 20 and the maximum is 100.
- `GET /api/v1/deliveries/:id` returns the related event and attempts in attempt
  number order, including start time, HTTP status and/or error. `nextAttemptAt`
  is shown only for a scheduled retry. A delivery outside the caller's account
  returns 404, just like a nonexistent delivery.

For example, a delivery can be `SUCCEEDED` with attempt 1 returning HTTP 503
and attempt 2 returning HTTP 200. Reading its history does not send a webhook. On a failed delivery use **Replay delivery**
(`POST /deliveries/:id/replay`); an active endpoint is required. The original ID and
attempts are preserved, with a fresh retry budget. Bulk replay:
`POST /endpoints/:id/replay-failed`. Both return 202, not a delivery receipt.

Use `GET /events` (page, limit, type, from, to) and `GET /events/:id` to trace an event,
including events with zero matching endpoints. `GET /health` checks PostgreSQL and
Redis; `GET /health/worker` checks a 15-second heartbeat published by a running worker.
Both health routes return 503 when unavailable and use the same /api/v1 prefix.

## Deploy on one Internet-facing host

Point a DNS hostname at the host and allow inbound TCP 80/443. In a production env
file outside source control set SITE_ADDRESS (bare hostname), POSTGRES_PASSWORD
(random hex, URL-safe) and JWT_SECRET (independent random secret, at least 32
characters). Use new secrets, not the development example. From the repository root:

```sh
docker compose --env-file /etc/hookrelay.env -p hookrelay-prod -f compose.production.yml up -d --build
```

Compose migrates before starting API and worker, and Caddy serves the console and
proxies /api/* on the same HTTPS origin. Neither PostgreSQL nor Redis publishes a
host port. Back up the PostgreSQL volume and keep Caddy's certificate volumes
across releases. Check https://YOUR_HOST/api/v1/health and /api/v1/health/worker.
For local development after upgrading, apply migrations before restarting both processes.

## Optional endpoint protection

Set INGEST_PER_SECOND (per producer key), ENDPOINT_PER_SECOND (minimum spacing),
ENDPOINT_CONCURRENCY (parallel claims per endpoint), and BREAKER_FAILURES (consecutive
failures before automatic pause). Zero disables each control by default. Limits
are shared across processes in PostgreSQL. A tripped endpoint retains pending and
new matching deliveries. A signed `hookrelay.probe` tests recovery after a minute;
only a successful probe reopens it. Manually paused endpoints are not probed.
`POST /endpoints/:id/rotate-secret` returns the new secret, with dual signatures
for 24 hours; repeat rotation during overlap returns 409.

## Automated verification

Tests use a separate local `hookrelay_test` database at port 55432 and Redis at
56379. They ignore the normal DATABASE_URL and refuse other database names/hosts.
They clean up only users/data created by the suite. Run from the repository root:

```powershell
docker compose -p hookrelay-test -f test/compose.yml up -d --wait
$env:DATABASE_URL='postgresql://hookrelay:hookrelay@127.0.0.1:55432/hookrelay_test?schema=public'
node node_modules/prisma/build/index.js migrate deploy
Remove-Item Env:DATABASE_URL
npm run build
npm run lint
npm test
npm run test:e2e
```

The migration command targets the test database in that shell only; normal API
startup reads `.env` again after the variable is removed. TEST_DATABASE_URL and
TEST_REDIS_URL can override the test connections (database must remain local and
named `hookrelay_test`). Stop this test stack with
`docker compose -p hookrelay-test -f test/compose.yml stop` when finished.

Jest uses Node's experimental VM modules for the installed NestJS ESM packages;
see [Jest ESM support](https://jestjs.io/docs/ecmascript-modules).
The suite proves 50-way identical ingestion, conflicting concurrent requests,
concurrent API-key limits, transaction rollback through an injected DB failure,
tenant isolation, revocation, SSRF validation and acceptance with Redis unavailable.
Delivery tests also cover concurrent claims, lease recovery, retry exhaustion,
and a signed request reaching a test receiver through the worker.

## Frontend

The React/Vite console lives in [`frontend/`](./frontend). It connects JWT accounts,
endpoint CRUD, API-key creation/revocation, producer-authenticated event ingestion,
and delivery/event history with single-delivery replay. Workspace settings are not editable.

```bash
cd frontend
npm install
npm run dev
```

It expects the API at `http://localhost:3000/api/v1` by default. Override it
with `frontend/.env` and `VITE_API_URL` when needed.

Run frontend checks with `npm --prefix frontend test` and `npm --prefix frontend run build`.

See [architecture](./docs/architecture.md), [security](./docs/security.md) and
[delivery guarantees](./docs/delivery-guarantees.md) for implemented behavior and
the worker's retry and recovery policies. Local Docker Desktop run with three replacement
workers: 1,000/1,000 deliveries succeeded after killing the first sender, zero observed
simultaneous duplicates, 215 ingestions/s and 93 first receipts/s during backlog drain.
DB creation to first receiver arrival: p50 3,292 ms, p95 6,138 ms. Full recovery took
about 60 s after replacement workers started. These are local measurements, not an SLA.
See the [load test](./tools/load-test/README.md) to reproduce.
