# HookRelay

HookRelay is a webhook event management platform built as a React + TypeScript frontend and an Express + TypeScript API backed by MongoDB. It implements user authentication, endpoint management, event ingestion, and an independently executable delivery worker.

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
- `PATCH /api/endpoints/:id` accepts one or more of `name`, `url`, and `enabled`. Unknown fields are rejected.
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

- `GET /api/events` supports `page` (default 1), `limit` (default 20, maximum 100), `status` (`pending`, `processing`, `retrying`, `delivered`, `failed`), `eventType`, `endpointId`, and `sort=asc|desc` (default `desc`, by creation date). The result contains `events` and `{ "page", "limit", "total", "totalPages" }` pagination metadata.
- `GET /api/events/:id` returns the event plus safe endpoint metadata (id, name, URL, enabled state). All event queries are scoped to the authenticated user.

## Delivery worker

The worker polls MongoDB for due `pending` and `retrying` events, claims each using a conditional atomic update, and sends an HTTP POST outside the API request lifecycle. Claims set a worker ID and expiration lease; expired leases are reconciled and rediscovered after process crashes. A `DeliveryAttempt` is written before the network operation and updated with the outcome. Attempt response bodies are stored up to the configured byte limit.

### Event state machine

```text
pending  ──claim──> processing ──2xx────────> delivered
                         │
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

The client provides Register, Login, Dashboard, Endpoints, Create Endpoint, Events, and Event Details routes. Dashboard totals come from backend endpoint/event queries, not seeded analytics. The access token is held in JavaScript memory and sent as a bearer token; reloading the page requires signing in again. This avoids persistent browser token storage, but is not a substitute for a future HttpOnly-cookie/session design if persistent sessions are needed.

## Checks

```powershell
npm run typecheck
npm test
npm run build
```

API and worker tests use mocked model operations for deterministic state behavior; the HTTP transport tests use controlled loopback servers and do not require a running MongoDB. MongoDB-specific atomicity should also be exercised against the production MongoDB topology before deployment. See [docs/architecture.md](docs/architecture.md) for detailed claim, delivery, recovery, and security flows.

## Current limitations

- Exactly-once delivery cannot be guaranteed over arbitrary HTTP networks; receiver-side deduplication is required.
- SSRF controls reject known non-public ranges and pin the selected address, but should be backed by deployment-level egress policy and maintained as registries change.
- Worker tests mock MongoDB operations; a live multi-worker MongoDB integration run is still required before production rollout.
- Browser authentication is in-memory and does not survive reloads.
