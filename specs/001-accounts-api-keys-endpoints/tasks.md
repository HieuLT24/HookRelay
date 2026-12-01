# Tasks: Accounts, API Keys, and Webhook Endpoints

Input: [spec](./spec.md), [plan](./plan.md), [data model](./data-model.md), [contracts](./contracts/rest-api.md).
Tests are required by Constitution IV/V. No delivery worker or send-time HTTP implementation is included.

## Existing implementation

NestJS, Prisma's six domain tables and initial migration, JWT/Argon2 auth and React auth already exist. API-key and endpoint modules are empty. Reuse these foundations. No automated tests currently exist.

## Phase 1: Setup

- [x] T001 Configure Jest, test TypeScript/lint settings and isolated PostgreSQL/Redis in test/; test commands discover runnable unit and integration suites (plan: testing).

## Phase 2: Foundation

- [x] T002 Validate startup configuration in src/config/environment.ts; reject missing/unsafe configuration, keep HTTP local-only (Constitution IV).
- [x] T003 Verify existing schema and add only missing indexes/checks in prisma/migrations/; key digest lookup is indexed and attempt counts cannot be negative (plan: persistence).

## Phase 3: US1 — Account access (P1)

Goal/independent test: register, login, GET /auth/me; reject bad/expired tokens and generic login failures.

- [x] T004 [US1] Cover FR-001–003 and SC-001 in test/week1.e2e-spec.ts with real PostgreSQL; verify normalized email, Argon2, JWT, unknown/deleted users and independent login throttling.
- [x] T005 [US1] Correct only failures found in existing src/modules/auth/; preserve 8–128 character passwords and one-hour access tokens without refresh tokens (FR-001–003).

## Phase 4: US2 — Producer API keys (P1)

Goal/independent test: create key, list metadata, authenticate, revoke; concurrent creation never exceeds 10 active keys.

- [x] T006 [US2] Implement controller/service/guard and DTOs in src/modules/api-keys/; SHA-256 only in DB, hr_live_<random>, optional name, non-expiring keys, one-time key response, tenant-scoped listing/revocation (FR-004–008).
- [x] T007 [US2] Verify key hash secrecy, immediate revocation, cross-tenant 404, and concurrent 10-key limit in test/week1.e2e-spec.ts against real PostgreSQL (SC-002, Constitution IV/V).

## Phase 5: US3 — Endpoint management (P1)

Goal/independent test: create/list/detail/patch/delete without cross-tenant access or lost history.

- [x] T008 [US3] Implement src/modules/endpoints/ CRUD/DTOs with non-empty event_types, free-form strings including *, ACTIVE/PAUSED/DISABLED, generated secret, masked lists and terminal soft delete; patch omitted fields remain unchanged (FR-008–011,015–016).
- [x] T009 [US3] Verify isolation, atomic rejected patches, generated/masked secret, duplicate URLs and retained delivery history in test/week1.e2e-spec.ts (SC-003).

## Phase 6: US4 — Unsafe destinations (P1)

Goal/independent test: reject private/reserved/mixed DNS results and unsafe URLs; accept public HTTPS and explicit local HTTP.

- [x] T010 [US4] Implement exported bounded DNS/IP validator in src/modules/endpoints/endpoint-url-validation.service.ts; reject credentials, unsafe ports, private/reserved IPv4/IPv6 and mixed answers; return validated addresses for future send-time pinning (FR-012–014, plan: reusable validator).
- [x] T011 [US4] Verify SSRF categories, malformed/alternate IP forms, DNS failures/mixed answers and revalidation after DNS changes in test/endpoint-url-validation.spec.ts; exercise rejection through real API/DB in test/week1.e2e-spec.ts (SC-004–005).

## Phase 7: Polish

- [x] T012 Document auth schemes/DTOs/errors in src/common/setup-api.ts and controllers; update README.md and docs/security.md with actual week-one behavior (contracts: Swagger, Constitution IV).
- [x] T013 Run build, lint, unit and real PostgreSQL/Redis integration checks; record results and remaining send-time consumer boundary here (Constitution V).

## Dependencies and execution

T001–003 precede story checks. Existing AuthModule supplies JWT to US2/US3; T010 must precede T008 URL persistence. US4 unit tests and US1 tests can be authored independently; integration test edits are sequential. No tasks are marked [P] because they share integration files. Ingestion is a separate [feature](../002-event-ingestion/spec.md) dependent on T006/T008. Delivery-engine consumption of validated IPs belongs to week two and is not claimed here.

MVP: US1 verification, then US2, US4 and US3; proceed to ingestion only after these boundaries work.

## Coverage

| Source requirement | Implementation or existing code | Verification | Expected result |
|---|---|---|---|
| FR-001–003, SC-001 | existing auth + T005 | T004 | valid account flow, generic failures, independent throttling |
| FR-004–007, SC-002 | T003, T006 | T007 | one-time key, hash-only storage, revoke, concurrent cap 10 |
| FR-008, SC-003 | T006, T008 | T007, T009 | cross-tenant reads/mutations rejected |
| FR-009–011,015–016 | T008 | T009 | partial updates atomic, secret policy, history retained |
| FR-012–014, SC-004–005 | T002, T010 | T011 | unsafe schemes/ports/IP/DNS rejected |
| Constitution IV/V, plan: persistence/docs | T001–003, T012 | T013 | validated env, real-service evidence, accurate docs |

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
