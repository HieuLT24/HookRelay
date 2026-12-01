# Plan: Durable Event Ingestion

Reuse NestJS EventsModule, Prisma Event/Delivery models and their unique/index constraints. API-key guard from feature 001 supplies tenant identity. Add DTO, controller, service; share request validation/body limit setup with tests. No new service or dependency.

Hash canonical JSON `{type,payload}` with SHA-256: recursively sort object keys, retain array order. Inside Prisma interactive transaction insert event, select matching active/non-deleted endpoints by userId, then createMany deliveries. The existing `(userId,idempotencyKey)` unique constraint serializes duplicate inserts. Catch P2002 outside the transaction and read the winner by tenant/key, compare requestHash and return its id or 409. Failed fan-out must roll back the event. No queue call exists in week one; PostgreSQL rows are the durable pending outbox.

Keep transaction/request work bounded by Prisma transaction timeouts and 256 KiB JSON body limit. Recursive canonicalization has a checked depth limit of 64 to reject excessively nested input with 400 instead of overflowing the stack. Unknown fields, invalid headers and payloads fail before writes. JSON null is valid inside the payload object. Omitted Idempotency-Key stays null.

Use real PostgreSQL/Redis at isolated test ports (test/compose.yml). Jest/Supertest validates the actual HTTP pipeline, simultaneous idempotency conflicts, tenant matching and rollback. A separate Redis port with no listener proves ingestion remains available without Redis. No queue/sweeper/worker claim is implied by these tests.
