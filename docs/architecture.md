# HookRelay architecture

HookRelay is a modular monolith with separate API and worker entry points.
PostgreSQL owns events, delivery state and attempts; Redis/BullMQ dispatches jobs
that contain only a delivery ID. Only the worker opens queue connections.

The domain modules live under `src/modules`, while queue, delivery, and recovery concerns live under `src/infrastructure`.

## Ingestion transaction

1. Authenticate the producer's SHA-256-hashed API key and derive tenant identity.
2. Validate body/header and canonicalize type/payload for the request hash.
3. In one transaction, insert event, select tenant endpoints that are ACTIVE,
   not deleted, and subscribed to the type or `*`, then insert PENDING deliveries.
4. Commit before returning 202. Zero eligible endpoints is a valid event.
5. On concurrent unique-key conflict, read the committed winner and compare hash;
   return its event ID or 409. Any delivery insertion failure rolls back the event.

Redis is not needed for acceptance. The worker polls up to 100 due rows per
scan and enqueues them with their delivery IDs as job IDs. Lost jobs can be
rebuilt from PostgreSQL on the next scan. Each worker can process eight jobs
concurrently; it doesn't hold a database transaction open while contacting a receiver.

## Data relationships

```mermaid
erDiagram
    users ||--o{ api_keys : owns
    users ||--o{ endpoints : owns
    users ||--o{ events : produces
    events ||--o{ deliveries : fans_out
    endpoints ||--o{ deliveries : receives
    deliveries ||--o{ delivery_attempts : records
```

Unique constraints enforce email and key digest uniqueness, tenant/idempotency-key
uniqueness, one delivery per event/endpoint, and one attempt number per delivery.
Indexes cover tenant/status endpoint selection, due deliveries and tenant history.
Checks require nonnegative attempt counts, positive attempt numbers and non-empty,
non-null endpoint subscriptions. Endpoint deletion updates deleted_at rather than
removing the row; delivery history is retained.

## Delivery lifecycle

```mermaid
stateDiagram-v2
    PENDING --> IN_FLIGHT: atomic claim
    IN_FLIGHT --> SUCCEEDED: receiver 2xx
    IN_FLIGHT --> RETRYING: failure with budget remaining
    IN_FLIGHT --> FAILED: attempt budget exhausted
    RETRYING --> IN_FLIGHT: retry due
    IN_FLIGHT --> IN_FLIGHT: expired lease, new attempt
    PENDING --> FAILED: endpoint unavailable
```

An atomic claim creates a numbered attempt and sets a lease. A result can only
complete the current in-flight attempt. Paused endpoints wait for resume; deleted
or disabled endpoints are not sent to when claimed. Manual replay reopens FAILED rows on active endpoints; cycle_start resets the retry budget without resetting attempt numbers.
