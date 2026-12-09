# Security

## Accounts and tenants

Passwords use Argon2id. JWTs last one hour; refresh tokens are not used. Login
failures have generic responses and per-IP/per-email throttling. The throttle is
process-local; shared throttling is needed before running multiple API instances.
API keys use 32 random bytes, stored only as SHA-256 digests. Every authentication
checks revocation. Full keys appear only on creation. Tenant-scoped row locks
serialize key creation so concurrent requests cannot exceed 10 active keys.

Management APIs derive tenant identity from JWTs. Producer ingestion derives it
from the key digest, never a client-provided tenant ID. Endpoint and key identifiers
belonging to other tenants return 404. Endpoint signing secrets are returned on
creation/detail and masked in lists; rotation supports a 24-hour overlap. Endpoint secrets are not encrypted at rest by the application.

## Endpoint URL policy

HTTPS and port 443 are the default. ALLOW_INSECURE_HTTP_ENDPOINTS=true permits
HTTP/port 80 only with NODE_ENV=development or test. This flag never permits private
destinations; localhost mock-receiver access is not enabled in this version.
Credentials, fragments, unsafe ports and unsupported schemes are rejected.

URL parsing normalizes alternate IPv4 representations. IPv4 private, loopback,
link-local/metadata, shared, documentation, multicast and reserved ranges are
blocked. IPv6 must be in the global unicast range, excluding blocked special,
documentation and 6to4 ranges; mapped IPv4, local and transition ranges outside
that range are rejected. Mixed public/blocked DNS answers fail closed.
DNS requests have bounded timeouts/tries, and validation returns checked addresses.

Before each attempt, the worker revalidates the URL and pins a fresh connection
to a checked address, retaining the hostname for TLS verification and Host.
It does not follow redirects. The deadline includes validation and connection;
response headers are limited to 16 KiB. For HTTP errors only, up to 2048 response bytes are sampled into the attempt record within the request deadline; snippets are not logged or exposed by the dashboard API.
Requests are signed as described in the [receiver guide](./receiver-guide.md).

## Request and configuration boundaries

JSON request bodies are limited to 256 KiB. DTOs reject unknown fields and invalid
nulls. Ingestion payloads must be objects, with a maximum nesting depth of 64.
Startup validates database/Redis URLs, JWT secret length, numeric settings and HTTP
opt-in. Do not log passwords, key values, signing secrets, payloads or receiver URLs.
The current services do not explicitly log these values.
