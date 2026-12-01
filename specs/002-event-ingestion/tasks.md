# Tasks: Durable Event Ingestion

Depends on feature 001 API-key authentication, endpoint CRUD and test infrastructure. Existing Event/Delivery schema is reused. Tests required by Constitution II/IV/V.

## Phase 1: Setup

- [x] T001 Reuse feature 001 test/compose.yml and src/common/setup-api.ts; verify producer authentication and bounded JSON parsing prerequisites.

## Phase 2: Foundation

- [x] T002 Implement deterministic bounded JSON hashing in src/modules/events/request-hash.ts; test key ordering, array order, JSON null and nesting limit in test/request-hash.spec.ts (FR-004).

## Phase 3: US1 — Durable fan-out (P1)

Independent test: submit via API key and query real PostgreSQL for one event and exactly the eligible deliveries.

- [x] T003 [US1] Implement src/modules/events/ DTO/controller/service; atomically persist event and matching active, non-deleted tenant deliveries; return 202 eventId without depending on Redis (FR-001–003).
- [x] T004 [US1] Verify fan-out, validation, payload limit, key revocation, tenant isolation, transaction rollback and Redis-unavailable acceptance in test/week1.e2e-spec.ts (FR-001–003; real PostgreSQL/Redis baseline).

## Phase 4: US2 — Idempotency (P1)

Independent test: 50 concurrent identical requests result in one event and one fan-out set.

- [x] T005 [US2] Validate Idempotency-Key and recover unique-conflict winner in src/modules/events/events.service.ts; same content returns original ID, changed content returns 409, absent keys stay independent (FR-004–005).
- [x] T006 [US2] Verify 50-way concurrency, changed-content conflicts, tenant-key independence and canonical JSON equivalence in test/week1.e2e-spec.ts against real PostgreSQL (FR-004–005).

## Phase 5: Polish

- [x] T007 Update docs/architecture.md, docs/delivery-guarantees.md and README.md to distinguish durable ingestion from future delivery; run build/lint/unit/integration checks and record results (Constitution V).

## Coverage and execution

| Source | Implementation | Verification | Expected result |
|---|---|---|---|
| FR-001–003 | T001, T003 | T004 | commit-before-202, atomic rollback, valid tenant fan-out, Redis independence |
| FR-004–005 | T002, T005 | T002, T006 | one event under concurrency, stable replay response or 409 |
| Constitution II/IV/V | T003, T007 | T004, T006, T007 | real-service evidence and accurate guarantees |

Execute foundation → US1 → US2 → polish. No [P] tasks: integration file/service edits overlap. Unit hashing tests can be prepared independently of API-key implementation. MVP includes both stories because ingestion idempotency is a week-one requirement.

## Validation results

Validated on 2026-12-01 with Node v24.19.0 and isolated PostgreSQL 16 / Redis 7:

- `npm run build`: PASS.
- `node node_modules/typescript/bin/tsc -p tsconfig.test.json`: PASS.
- `npm run lint`: PASS.
- `npm test`: 4 suites, 36 tests PASS.
- `npm run test:e2e`: 1 suite, 12 integration tests PASS, clean exit.
- Three committed-schema migrations applied successfully to local hookrelay_test (initial + two week-one migrations).
- Integration evidence: 50 identical concurrent ingestions => one event/fan-out set; 20 conflicting concurrent requests => 10 accepted/10 conflicts and one immutable event; 15 concurrent key creations => 10 keys/5 conflicts; injected DB trigger failure => no partial event; real Redis baseline plus unavailable Redis => ingestion still commits.
- Jest emits the expected Node experimental VM modules notice. No benchmark or outbound delivery guarantee is claimed.
- Send-time HTTP pinning, HMAC, worker claims/retries and sweeper recovery remain week-two work. The exported URL validator is tested independently; no sender is implemented.
