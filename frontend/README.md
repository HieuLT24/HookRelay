# HookRelay frontend

React/Vite frontend for the HookRelay developer console.

## Structure

- `src/app/` — session bootstrap and authenticated application shell.
- `src/config/` — environment-backed frontend configuration.
- `src/lib/` — transport and cross-feature utilities.
- `src/features/auth/` — registration, login, JWT session bootstrap, and sign out.
- `src/features/endpoints/` — receiver list, detail, creation, editing, deletion and signing-secret reveal.
- `src/features/api-keys/` — producer key metadata, one-time secret creation and revocation.
- `src/features/events/` — producer-authenticated event ingestion.
- `src/features/delivery/` — sidebar, account details, filtered delivery history and attempt detail.
- `src/styles.css` — shared typography and auth layout.

## Connected backend features

The console only calls APIs currently implemented in the backend:

| Area | API | Behavior |
| --- | --- | --- |
| Accounts | `POST /auth/register`, `POST /auth/login`, `GET /auth/me` | Register, sign in, restore session and view real account details. |
| Endpoints | `GET/POST /endpoints`, `GET/PATCH/DELETE /endpoints/:id` | Manage URL, description, exact event subscriptions and ACTIVE/PAUSED/DISABLED status. |
| Producer keys | `GET/POST /api-keys`, `DELETE /api-keys/:id` | Create, list prefixes and revoke keys. Full keys appear only in their creation result. |
| Event ingestion | `POST /events` | Submit a JSON object with a producer key and optional `Idempotency-Key`; display the accepted event ID. |
| Delivery history | `GET /deliveries`, `GET /deliveries/:id` | Filter and page through your deliveries; open one to see its event, each attempt and any scheduled retry. |

Replay, standalone event history, health and settings APIs are not implemented.

JWTs are stored in `sessionStorage`. A dashboard `401` returns to sign-in; a bad
producer key does not sign the dashboard out. Logout clears the local JWT because
there is no server-side logout endpoint. Producer keys entered in the event form
are not persisted and are cleared on navigation. A newly created API key cannot
be retrieved after its one-time result is dismissed or the user leaves the page.

Endpoint `*` subscribes to every event; other names match exactly, not by prefix.
Subscriptions are edited as a JSON array to preserve literal names. Endpoint
updates send only changed fields, so pausing a receiver does not revalidate an
unchanged URL.
HTTP 202 confirms durable ingestion, not successful webhook delivery.

## Local development

First start the API using the [repository setup](../README.md#local-setup).
The backend requires `DATABASE_URL`, `REDIS_URL` and `JWT_SECRET` from its
environment template. Then open a separate terminal and keep Vite running:

```powershell
cd frontend
npm install
npm.cmd run dev
```

Set `VITE_API_URL` in `.env.local` when the API is not running at the default
`http://localhost:3000/api/v1`.

The API's `FRONTEND_ORIGIN` must include the Vite URL. Its default allows
`http://localhost:5173`. Restart Vite after changing its environment variables.

## Verification

```powershell
npm.cmd test
npm.cmd run build
```

The tests check transport behavior, JWT/producer authentication separation,
idempotency headers, validation, empty delete responses and connection failures
without touching a database.
