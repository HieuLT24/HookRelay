# Feature: Durable Event Ingestion (week one, days 6–7)

Source: project brief §§4.1 C, 6.2, 6.8, 7, 9.4, 11.3 and Constitution II/IV/V.
Depends on [accounts/API keys/endpoints](../001-accounts-api-keys-endpoints/spec.md).

## US1 — Submit an event (P1)

A producer submits `{type, payload}` with its API key to POST /api/v1/events.

- FR-001: return 202 `{eventId}` only after the event and exactly one PENDING delivery per matching, active, non-deleted tenant endpoint commit in one PostgreSQL transaction. Match type or `*`; zero matching endpoints is valid.
- FR-002: payload is a JSON object; non-empty type is at most 255 characters. Reject unknown fields and request bodies over 256 KiB. Reject inactive/revoked/invalid producer keys.
- FR-003: PostgreSQL owns pending work. No Redis operation is required for acceptance; actual queue dispatch, retries, signing and sweeping are week-two work.

Acceptance: exact/wildcard subscriptions match once, foreign/paused/disabled/deleted endpoints do not; a forced delivery-insert failure leaves no event behind; Redis unavailable does not prevent acceptance.

## US2 — Repeat a request safely (P1)

- FR-004: optional Idempotency-Key is 1–255 visible ASCII characters (no spaces). Within a tenant, equal key and equal type/payload return the original eventId with 202. Object key ordering does not change equality; array order does. Same key with different content returns 409. No key means independent events. Keys persist with events; no expiry in this feature.
- FR-005: concurrent identical requests create one event and one fan-out set, enforced by the existing unique constraint. A request may receive 409 with Retry-After if the first transaction is still unresolved; ordinary completed duplicates must return the original event.

Acceptance: 50 concurrent identical requests yield one persisted event and one set of deliveries; differing concurrent content never mutates the original event. Same key in different tenants is independent.

## Boundaries and evidence

API-key/endpoint contracts come from feature 001; no dashboard work, JWT event-query APIs, queue dispatch or delivery guarantees are implemented here. Required evidence: automated real PostgreSQL/Redis integration tests for atomic rollback, fan-out isolation, concurrency, key revocation and Redis-unavailable acceptance. Do not describe pending events as delivered.
