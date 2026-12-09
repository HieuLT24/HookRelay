# Delivery guarantees

## Implemented in week one

202 means the event and its eligible PENDING delivery rows committed atomically
to PostgreSQL. A delivery insert failure leaves no partial event. Acceptance does
not depend on Redis. Equal tenant/idempotency-key and equal type/payload reuse the
event; changed content returns 409. Database uniqueness handles concurrent ingestion.
Events with no matching endpoints are retained with no delivery rows.

## From acceptance to delivery

HookRelay targets at-least-once delivery. It does not guarantee exactly-once delivery
or event ordering. Receivers must deduplicate using a stable webhook ID and process
events idempotently. A receiver may accept a request before a worker crashes without
recording success, so recovery can resend it.

A 202 from the API does not mean the receiver has been contacted. A 2xx from
the receiver completes the delivery. Any other status, timeout, validation or
network failure uses exponential backoff starting at one second, with ?20% jitter on a base capped at one hour. A valid Retry-After (seconds or HTTP date, bounded to 24 hours) sets a minimum. The
worker scans roughly once per second, so these are minimum delays.
`WEBHOOK_MAX_RETRIES` is in addition to the first attempt (default: 8 retries).
Exhausting the budget leaves a FAILED row, not a promise of eventual success.

If a worker exits before recording a result, the next claim after lease expiry
marks that attempt `lease_expired`. The lease spans the configured HTTP deadline
plus 30 seconds. Recovery consumes the same attempt budget and ignores results
from workers whose attempts have already been replaced. Single and bulk replay keep the same webhook ID and preserve earlier attempts.
