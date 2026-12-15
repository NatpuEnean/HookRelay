# HookRelay

HookRelay is a reliable webhook delivery and event management platform built with MongoDB, Express.js, React.js, and Node.js, featuring asynchronous delivery, automatic retries, HMAC request signing, event replay, and delivery observability.

## Problem and overview

Webhook producers should not have to wait for an external receiver to respond before persisting an event. HookRelay accepts authenticated events into MongoDB, then independent workers deliver them asynchronously, record attempts, and retry transient failures. The dashboard exposes event state, endpoint health, and delivery history.

### Key features

- Bearer-token authentication, owner-scoped APIs, bcrypt password hashing, and encrypted endpoint secrets.
- Event ingestion and filtering with a React dashboard, including dashboard-based test-event creation.
- MongoDB-backed asynchronous delivery, atomic worker claims, expiring leases, persisted retry scheduling, and crash recovery.
- HMAC-SHA256 signed requests, bounded attempt-response storage, and SSRF checks with DNS validation, address pinning, and redirects disabled.
- Endpoint pause/resume, endpoint testing, event replay, attempt history, and delivery analytics.

### Technology stack

- **Frontend:** React 19, TypeScript, React Router, Vite 6, Tailwind CSS 4.
- **Backend:** Node.js 20+, Express 5, TypeScript, Mongoose 9, Zod 4.
- **Persistence and delivery:** MongoDB, independent Node worker processes, native HTTP(S) transport.
- **Security:** bcryptjs, HS256 JWTs, AES-256-GCM secret encryption, HMAC-SHA256 signatures.

### Architecture

```mermaid
flowchart LR
  Browser[React SPA] -->|Bearer-authenticated JSON API| API[Express API]
  API -->|Persist events and endpoint state| Mongo[(MongoDB)]
  Worker[Standalone delivery worker(s)] -->|Atomic claims, leases, attempts| Mongo
  Worker -->|Pinned HMAC-signed HTTP POST| Receiver[Registered HTTP(S) receiver]
  Browser -->|Vite /api proxy in development| API
```

### Event lifecycle

```text
Authenticated POST /api/events
  -> validate owner and enabled endpoint
  -> persist pending event
  -> worker atomically claims due event
  -> create delivery attempt and send signed request
  -> delivered (2xx), retrying (retryable failure), or failed
  -> optional replay creates a separate linked execution
```

### Database schema overview

| Collection | Purpose |
| --- | --- |
| `users` | Normalized unique email, profile name, and bcrypt password hash. |
| `endpoints` | Owner, destination, enabled/paused state, and AES-GCM secret envelope. |
| `events` | Owner, endpoint, payload, event state, retry/lease metadata, idempotency key, and replay links. |
| `deliveryattempts` | Per-execution attempt number, outcome, bounded response data, and retry schedule. |
| `endpointtests` | Separate history for signed endpoint test requests; not mixed with production events. |

See [docs/architecture.md](docs/architecture.md) for indexes, state transitions, recovery behavior, signing, and security boundaries.

## Requirements and setup

- Node.js 20 or newer
- npm 10 or newer
- MongoDB reachable by the API

Install dependencies from the repository root:

```powershell
npm install
Copy-Item server\.env.example server\.env
```

Generate dedicated values and place them in `server\.env`:

```powershell
node -e "const c=require('node:crypto'); console.log('JWT_SECRET='+c.randomBytes(32).toString('base64')); console.log('ENDPOINT_ENCRYPTION_KEY='+c.randomBytes(32).toString('base64'))"
```

Set `MONGODB_URI` to your MongoDB connection string. Do not commit `server\.env`, reuse example secrets, or expose generated endpoint secrets.

## Run locally

From the repository root, start the API and frontend in separate terminals:

```powershell
npm run dev:server
npm run dev:client
npm run dev:worker
```

The API listens at `http://localhost:3000`; Vite serves the frontend at `http://localhost:5173` and proxies `/api` requests to the API. For a separate deployed API origin, set the frontend build variable `VITE_API_URL` to its `/api` base URL. The API requires MongoDB to be available before startup.

Build all workspaces before running the production worker:

```powershell
npm run build
npm run start:worker
```

Run one or more worker processes alongside the API. Workers coordinate through conditional MongoDB updates; no Redis or external queue is used.

## API conventions

All endpoints are under `/api`. Protected routes require:

```http
Authorization: Bearer <accessToken>
```

Errors use `{ "success": false, "error": { "code": "...", "message": "..." } }`. Request bodies are JSON. Email addresses are trimmed and lowercased. Passwords must contain 8–72 UTF-8 bytes.

### Authentication

#### Register

`POST /api/auth/register` (201; duplicate email is 409)

```json
{ "name": "Ada Lovelace", "email": "ada@example.com", "password": "a-strong-password" }
```

```json
{ "user": { "id": "65f000000000000000000001", "name": "Ada Lovelace", "email": "ada@example.com" } }
```

Passwords are hashed with bcrypt; password hashes are never returned.

#### Login

`POST /api/auth/login` (200; invalid credentials are 401)

```json
{ "email": "ada@example.com", "password": "a-strong-password" }
```

```json
{
  "user": { "id": "65f000000000000000000001", "name": "Ada Lovelace", "email": "ada@example.com" },
  "accessToken": "<JWT>",
  "tokenType": "Bearer",
  "expiresIn": 900
}
```

`GET /api/auth/me` returns `{ "user": { "id": "...", "name": "...", "email": "..." } }` for the bearer-token identity.

### Endpoints

Every endpoint route requires authentication. Endpoint ownership is derived from the token, never from request data.

- `POST /api/endpoints` creates an endpoint (201). Supply `{ "name": "Orders", "url": "https://example.com/hooks" }`. The response contains an `endpoint` and a randomly generated `secret`; save the secret immediately because it is returned only at creation. Its AES-256-GCM envelope is stored in MongoDB.
- `GET /api/endpoints` lists the caller's active endpoints. Secrets are never included.
- `GET /api/endpoints/:id` reads a caller-owned endpoint without its secret.
- `PATCH /api/endpoints/:id` accepts one or more of `name`, `url`, `enabled`, and `paused`. Unknown fields are rejected.
- `DELETE /api/endpoints/:id` deactivates the endpoint and retains it for existing event history.

Only valid HTTP(S) URLs without embedded credentials are accepted. Attempting to access another user's endpoint returns 404.

### Events

Every event route requires authentication.

#### Ingest an event

`POST /api/events` (201; duplicate per-user idempotency key is 409)

```json
{
  "endpointId": "65f000000000000000000002",
  "eventType": "order.created",
  "payload": { "orderId": "ORD-1001", "amount": 1499, "currency": "INR" },
  "idempotencyKey": "order-1001-created"
}
```

```json
{
  "event": {
    "id": "65f000000000000000000003",
    "endpointId": "65f000000000000000000002",
    "eventType": "order.created",
    "payload": { "orderId": "ORD-1001", "amount": 1499, "currency": "INR" },
    "status": "pending",
    "attemptCount": 0,
    "nextAttemptAt": "2026-12-14T08:55:00.000Z",
    "createdAt": "2026-12-14T08:55:00.000Z"
  }
}
```

The endpoint must belong to the caller and be enabled. Events are persisted before the response and begin in `pending` with zero attempts. The API does not wait for delivery.

#### Retrieve events

- `GET /api/events` supports `page` (default 1), `limit` (default 20, maximum 100), `status` (`pending`, `processing`, `retrying`, `paused`, `delivered`, `failed`), `eventType`, `endpointId`, and `sort=asc|desc` (default `desc`, by creation date). The result contains `events` and `{ "page", "limit", "total", "totalPages" }` pagination metadata.
- `GET /api/events` also accepts `search`, matching event type text or an exact event ID.
- `GET /api/events/:id` returns the event plus safe endpoint metadata (id, name, URL, enabled and paused states). All event queries are scoped to the authenticated user.
- `GET /api/events/:id/attempts` returns paginated attempts (`page`, `limit`, optional `status=started|succeeded|failed`): attempt number, status, HTTP status, safe error, duration, attempt time, retry time, and execution event ID. Remote response bodies and endpoint secrets are intentionally excluded.
- `POST /api/events/:id/replay` accepts delivered or failed events and returns `202` with a new execution event. The original event, status, and attempts remain unchanged. The new execution links to the original with `replayOf`; its outgoing body ID and `X-HookRelay-Event-Id` remain the original stable ID. A conditional MongoDB reservation prevents overlapping replay runs. Replay metadata records the initiating user and timestamp. Replay is a new delivery and may repeat an external side effect; receiver-side deduplication remains necessary.

### Dashboard and endpoint controls

- `GET /api/dashboard` returns MongoDB-derived metrics and recent activity. Event-state counts and success rate use original events created in the trailing 30 days. Success rate is `delivered / (delivered + failed)` and excludes non-terminal events. Average latency is the mean successful-attempt duration in that window. Endpoint totals count active, non-deleted endpoints at request time. Recent activity contains at most 12 user-owned attempts from the same 30-day window. Replay executions do not inflate logical event totals; replay attempts are included in latency and activity.
- `POST /api/endpoints/:id/pause` and `POST /api/endpoints/:id/resume` temporarily hold and release queued events without changing the endpoint enabled state. `PATCH /api/endpoints/:id` also accepts `paused`; `enabled` continues to control whether new events may be created.
- `POST /api/endpoints/:id/test` sends a signed `hookrelay.endpoint.test` request through the regular SSRF checks, pinned HTTP transport, HMAC signing, and timeout settings. Test results are stored separately from production events. The response includes the actual result status, HTTP status, duration, and safe error message; a remote failure is never reported as success. Disabled and foreign endpoints are rejected.
- `GET /api/endpoints` includes the most recent successful and failed production delivery timestamps. Endpoint URLs/status are available to the owner; secrets are never included in reads.

Pausing an endpoint holds queued deliveries in `paused` state for resume; disabling prevents new event ingestion and fails queued paused events. The worker checks endpoint state before starting delivery. A request already transmitted is allowed to finish because it cannot be recalled.

## Delivery worker

The worker polls MongoDB for due `pending` and `retrying` events, claims each using a conditional atomic update, and sends an HTTP POST outside the API request lifecycle. Claims set a worker ID and expiration lease; expired leases are reconciled and rediscovered after process crashes. A `DeliveryAttempt` is written before the network operation and updated with the outcome. Attempt response bodies are stored up to the configured byte limit.

### Event state machine

```text
pending  ──claim──> processing ──2xx────────> delivered
                         │
                         ├──endpoint paused──> paused ──resume──> pending
                         ├──retryable error──> retrying ──due claim──> processing
                         └──permanent/exhausted──────────> failed
```

Delivery is **at least once**, not exactly once. A receiver may accept an HTTP request while the worker loses the response or crashes before persisting success. The lease recovery path must retry an outcome that is unknown, which can deliver the same event again. Receivers should deduplicate using the stable `X-HookRelay-Event-Id` (or body `id`) and persist that deduplication atomically with their side effect.

### Retry configuration

All values are validated at worker startup in `server\.env`:

| Variable | Default | Meaning |
| --- | ---: | --- |
| `WORKER_POLL_INTERVAL_MS` | `1000` | Idle polling interval |
| `WORKER_LEASE_MS` | `60000` | Claim lease; must exceed DNS plus request timeout budgets |
| `DELIVERY_DNS_TIMEOUT_MS` | `5000` | Maximum time waiting for system DNS lookup |
| `DELIVERY_CONNECTION_TIMEOUT_MS` | `5000` | Socket/TLS connection timeout |
| `DELIVERY_REQUEST_TIMEOUT_MS` | `15000` | Total HTTP request timeout |
| `DELIVERY_MAX_ATTEMPTS` | `5` | Maximum counted delivery attempts |
| `DELIVERY_INITIAL_DELAY_MS` | `1000` | First retry backoff base |
| `DELIVERY_MAX_DELAY_MS` | `60000` | Backoff cap |
| `DELIVERY_RETRY_JITTER_RATIO` | `0.2` | Symmetric jitter ratio, from 0 to 1 |
| `DELIVERY_RESPONSE_BODY_MAX_BYTES` | `4096` | Maximum response bytes stored per attempt |

For attempt `n`, base delay is `min(maxDelay, initialDelay × 2^(n-1))`; the worker multiplies by a random factor in `[1-jitterRatio, 1+jitterRatio]` and caps the result. `nextAttemptAt` is persisted, so restarting the API or worker does not reset retry timing. HTTP 4xx/5xx, network errors, timeouts, and DNS lookup failures retry until the limit. Unsafe destinations, missing/disabled endpoints, corrupt secrets, and redirects are permanent failures. Redirects are never followed.

### Delivery signature

Each POST includes:

- `X-HookRelay-Event-Id`: stable MongoDB event ID
- `X-HookRelay-Event-Type`: event type
- `X-HookRelay-Timestamp`: Unix time in seconds
- `X-HookRelay-Signature`: `sha256=<hex>`

The body is serialized once and signed exactly as sent:

```json
{
  "id": "65f000000000000000000003",
  "eventType": "order.created",
  "createdAt": "2026-12-14T08:55:00.000Z",
  "payload": { "orderId": "ORD-1001", "amount": 1499 }
}
```

The signature is `HMAC-SHA256(endpointSecret, timestamp + "." + rawRequestBody)`. A receiver should use the unparsed raw body bytes, reject timestamps outside its freshness window, and compare the expected and supplied digest with a constant-time comparison. The server exports `verifyDeliverySignature` for tests and receiver examples.

### SSRF policy and limitations

Destinations must use HTTP(S), resolve successfully, and have **all** resolved addresses in the publicly routable IPv4/IPv6 ranges permitted by the current block policy. Loopback, private, link-local, carrier-grade NAT, IPv4-mapped/translation and reserved IPv6 ranges, cloud metadata IPs, and local-only hostnames are rejected. The HTTP client connects directly to one validated IP address while preserving the original Host header and HTTPS SNI/certificate check; it does not perform a second DNS lookup. Redirects are disabled and treated as permanent failures.

This is defense in depth, not a claim that SSRF risk is eliminated: address registries and cloud-specific ranges evolve, and system DNS lookups cannot be cancelled even though the worker applies a timeout. Keep the range policy updated and enforce outbound egress restrictions at the network layer in production. Tests use controlled DNS answers and loopback-only HTTP servers; no third-party test traffic is sent.

## Frontend

The client provides Register, Login, Dashboard, Endpoints, Create/Edit Endpoint, Events, Event Details, and Settings routes. Dashboard values come from the backend aggregation API, not seeded analytics. Endpoint tools include enable/disable, edit, test, and last success/failure timestamps. Event details show attempt history, response status, retry time, and replay controls. The access token is held in JavaScript memory and sent as a bearer token; reloading the page requires signing in again. This avoids persistent browser token storage, but is not a substitute for a future HttpOnly-cookie/session design if persistent sessions are needed.

### Screenshots

These captures use a disposable local demo account and API-backed MongoDB data; no webhook delivery was triggered.

![HookRelay dashboard with live event and endpoint metrics](docs/dashboard-screenshot.png)

## Security and deployment

- Passwords use bcrypt; JWT verification accepts only HS256 and checks expiry. Resource queries are scoped to the authenticated owner.
- Endpoint secrets are encrypted with AES-256-GCM at rest, excluded from default selection/serialization, and shown only once at endpoint creation.
- Delivery targets are re-resolved, public-address checked, and IP-pinned for each send. Redirects are not followed. Endpoint testing uses the same secure transport.
- JSON request bodies are capped at 1 MiB. Login, registration, endpoint testing, and API traffic have process-local rate limits. Configure `TRUST_PROXY_HOPS` only for the known number of trusted reverse proxies.
- CORS is disabled unless explicit origins are configured through the comma-separated `CORS_ORIGINS` allowlist. Same-origin deployments and Vite's `/api` proxy do not require cross-origin access.
- Request logs omit URLs, headers, request/response bodies, and secrets. Unexpected API 5xx responses log only the error class, method, and route template; client responses omit stack traces and raw database messages.

### Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `MONGODB_URI` | Yes | MongoDB connection string; use authenticated TLS in production. |
| `JWT_SECRET` | Yes | Unique secret of at least 32 characters. Generate a random value; the checked-in example is blank and rejected. |
| `ENDPOINT_ENCRYPTION_KEY` | Yes | Base64-encoded 32-byte AES-256 key. Losing it without a migration makes stored endpoint secrets unreadable. |
| `NODE_ENV` | No | `development`, `test`, or `production`; defaults to `development`. |
| `PORT` | No | API listen port; defaults to `3000`. |
| `CORS_ORIGINS` | No | Comma-separated exact browser origins; empty by default. |
| `TRUST_PROXY_HOPS` | No | Number of trusted reverse-proxy hops; default `0`. |
| `JWT_ACCESS_TOKEN_TTL_SECONDS` | No | Access-token expiry in seconds; defaults to `900`. |
| `WORKER_POLL_INTERVAL_MS`, `WORKER_LEASE_MS` | No | Worker polling and claim lease; see [retry configuration](#retry-configuration) and `.env.example` for bounds. |
| `DELIVERY_*` | No | DNS/network timeouts, retry limits/backoff, and response storage cap; see [retry configuration](#retry-configuration). |

### Separate production processes

No deployment provider or production credentials were configured for this audit; **deployment was not performed**. For a deployment:

1. **API:** configure the required environment variables, build with `npm run build --workspace server`, run `npm run start --workspace server`, and monitor `GET /api/health` (returns `503` unless MongoDB is connected).
2. **Worker:** run one or more `npm run start:worker --workspace server` processes with the same MongoDB, JWT, encryption, and delivery configuration. Use the platform's process manager to restart failed workers and forward termination signals.
3. **Frontend:** set `$env:VITE_API_URL = 'https://api.example.com/api'`, build with `npm run build --workspace client`, then serve `client/dist` from a static host or reverse proxy. Set `CORS_ORIGINS` to the exact public frontend origin at the API.
4. Terminate TLS at a trusted edge, set `TRUST_PROXY_HOPS` to the actual trusted proxy count, restrict outbound network egress independently of the in-app SSRF checks, and keep secrets in the hosting platform's secret manager.

## Checks

Run these commands from the repository root in Windows PowerShell:

```powershell
npm install
npm run typecheck
npm test
npm run build
npm audit
git diff --check
```

| Check | Latest verified result | Scope |
| --- | --- | --- |
| `npm install` | Passed; dependencies were up to date and the audit found 0 vulnerabilities. | Local npm dependency installation |
| `npm run typecheck` | Passed for the client and server workspaces. | Automated static validation |
| `npm test` | Passed: 89 tests across 13 test files. | Automated server test suite |
| `npm run build` | Passed: client and server builds completed successfully. | Automated workspace build |
| `npm audit` | Passed: 0 vulnerabilities found. | npm dependency audit |
| `git diff --check` | Passed: no whitespace errors found. | Working-tree validation |

The repository's API/worker unit tests use mocked model operations for deterministic state behavior; HTTP transport tests use controlled loopback servers. These automated tests do not constitute live integration verification.

An additional disposable local MongoDB run exercised real API persistence, secret decryption, owner isolation, pause/resume, dashboard/history/replay routes, competing claims from two worker processes, and expired-lease/attempt recovery. Replay terminal state and interrupted attempts were seeded in the isolated test database. No real webhook was sent.

## AI-Assisted Development – Code0

Code0, the VS Code extension provided by Frigga Cloud Labs, was used as an AI-assisted development tool during HookRelay development. Code0 may have assisted with investigation, implementation suggestions, review, or validation, but it did not independently build the application. Implementation decisions and all code or documentation outputs were reviewed and verified by the developer before use.

### Activity 1 - Codebase Understanding and Architecture

- **Code0 assistance:** Used Code0 to inspect the client, Express API, worker, services, Mongoose models, routes, and test structure and to understand relationships among event ingestion, MongoDB persistence, delivery claims, retry processing, and dashboard queries.
- **Independent verification:** Reviewed the implementation files and [docs/architecture.md](docs/architecture.md), traced API routes through controllers and services, and checked the README against the repository structure.
- **Outcome:** HookRelay's modular-monolith architecture and separate API/worker process model were understood and documented consistently.

### Activity 2 - Backend API Development

- **Code0 assistance:** Used Code0 to review Express.js route composition, Zod request validation, authentication middleware, centralized error handling, and service/controller behavior for authentication, endpoints, events, dashboard metrics, replay, and endpoint testing.
- **Independent verification:** Reviewed protected-route ownership boundaries and HTTP responses, then ran the automated API and service test suite and workspace type checks.
- **Outcome:** The Express API implementation was reviewed across authorization, validation, owner scoping, and response behavior.

### Activity 3 - Database Integration

- **Code0 assistance:** Used Code0 to review MongoDB/Mongoose schemas and indexes for users, endpoints, events, delivery attempts, and endpoint tests, along with atomic delivery claims, lease handling, replay relationships, and persisted retry metadata.
- **Independent verification:** Reviewed the model definitions and state-transition code, and ran model tests plus a disposable local-MongoDB integration exercise.
- **Outcome:** Database relationships, ownership checks, lease behavior, and persisted delivery state were documented and validated as implemented.

### Activity 4 - Debugging and Refactoring

- **Code0 assistance:** Used Code0 to investigate implementation issues and refactor or review delivery-state transitions, signing and SSRF code, endpoint controls, dashboard aggregation, replay behavior, and error handling.
- **Independent verification:** Reproduced or inspected relevant code paths, reviewed resulting diffs, and confirmed behavior with focused automated tests and the complete test suite.
- **Outcome:** Suspected defects and implementation inconsistencies were investigated, with final changes reviewed and validated before use.

### Activity 5 - Testing and Validation

- **Code0 assistance:** Used Code0 to review test organization, delivery and security test coverage, environment validation, and failure scenarios, and to assist with test or validation debugging.
- **Independent verification:** Independently ran `npm install`, `npm run typecheck`, `npm test`, `npm run build`, `npm audit`, and `git diff --check`; also separated live integration and automated-loopback coverage.
- **Outcome:** The project passed 89 automated tests across 13 files, workspace type checks and builds, and the npm audit with 0 vulnerabilities.

## Current limitations

- Exactly-once delivery cannot be guaranteed over arbitrary HTTP networks; receiver-side deduplication is required.
- SSRF controls reject known non-public ranges and pin the selected address, but should be backed by deployment-level egress policy and maintained as registries change.
- Live external webhook delivery has not been verified.
- Independent HMAC verification against a live receiver has not been verified.
- HTTP 500 followed by a successful retry has not been verified.
- Windows process-level graceful shutdown verification was inconclusive.
- Production deployment has not been performed.
- Browser authentication is in-memory and does not survive reloads.
- Rate-limit state is in-process and is not coordinated across API replicas. Use a shared edge limiter when horizontally scaling.
- Endpoint tests are stored separately from production events; there is not yet a dedicated test-history API.
