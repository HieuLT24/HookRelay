# Delivery guarantees

## Implemented in week one

202 means the event and its eligible PENDING delivery rows committed atomically
to PostgreSQL. A delivery insert failure leaves no partial event. Acceptance does
not depend on Redis. Equal tenant/idempotency-key and equal type/payload reuse the
event; changed content returns 409. Database uniqueness handles concurrent ingestion.
Events with no matching endpoints are retained with no delivery rows.

## Target for week two

HookRelay targets at-least-once delivery. It does not guarantee exactly-once delivery
or event ordering. Receivers must deduplicate using a stable webhook ID and process
events idempotently. A receiver may accept a request before a worker crashes without
recording success, so recovery can resend it.

HTTP sending, stable webhook headers, retries and sweeper recovery are not implemented
yet. Pending database rows currently remain pending; a 202 response does not mean
the receiver has been contacted. Worker-crash and multi-worker delivery guarantees
will require separate failure-injection/concurrency tests.
