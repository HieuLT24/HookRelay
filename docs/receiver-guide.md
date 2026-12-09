# Receiver guide

HookRelay sends a JSON POST with `id` (event ID), `type`, `payload` and
`createdAt` (event creation time). Delivery is at-least-once and not ordered.

1. Read the raw body bytes before JSON parsing. Read `X-Webhook-Id` (delivery
   ID), `X-Webhook-Timestamp` (Unix seconds) and `X-Webhook-Signature`.
2. Reject malformed headers and timestamps outside your tolerance (for example,
   five minutes in either direction). Each retry is signed with its send time.
3. With the endpoint signing secret as the UTF-8 key, compute HMAC-SHA256 over
   the UTF-8 bytes of `<deliveryId>.<timestamp>.` followed by the unmodified
   body bytes. The signature header is `v1=<64 lowercase hex digits>`. During rotation there are two such values separated by a comma. Accept a match against either signature. Compare
   the digests in constant time before trusting the ID or processing the event.
4. Record the verified delivery ID atomically with your work, or with a durable
   handoff to your queue. Return 2xx after that commit, including for duplicates
   already accepted. The same delivery ID is reused across retries and manual replay.

See the [runnable verifier](../tools/mock-receiver/server.cjs) for signature and timestamp checks. A `hookrelay.probe` event is a connectivity check: acknowledge with 2xx without business side effects.
