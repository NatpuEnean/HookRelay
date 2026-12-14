# HookRelay

HookRelay is a webhook event management platform built as a React + TypeScript frontend and an Express + TypeScript API backed by MongoDB. This phase implements user authentication, endpoint management, event ingestion, and event history. Delivery and retry processing are intentionally deferred.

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

Set `MONGODB_URI` to your MongoDB connection string. `JWT_ACCESS_TOKEN_TTL_SECONDS` defaults to 900 seconds. Do not commit `server\.env`, reuse example secrets, or expose the generated endpoint secret.

## Run locally

From the repository root, start the API and frontend in separate terminals:

```powershell
npm run dev:server
npm run dev:client
```

The API listens at `http://localhost:3000`; Vite serves the frontend at `http://localhost:5173` and proxies `/api` requests to the API. For a separate deployed API origin, set the frontend build variable `VITE_API_URL` to its `/api` base URL. The API requires MongoDB to be available before startup.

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

The endpoint must belong to the caller and be enabled. Events are persisted before the response, begin in `pending` with zero attempts, and are not delivered in this phase.

#### Retrieve events

- `GET /api/events` supports `page` (default 1), `limit` (default 20, maximum 100), `status`, `eventType`, `endpointId`, and `sort=asc|desc` (default `desc`, by creation date). The result contains `events` and `{ "page", "limit", "total", "totalPages" }` pagination metadata.
- `GET /api/events/:id` returns the event plus safe endpoint metadata (id, name, URL, enabled state). All event queries are scoped to the authenticated user.

## Frontend

The client provides Register, Login, Dashboard, Endpoints, Create Endpoint, Events, and Event Details routes. Dashboard totals come from backend endpoint/event queries, not seeded analytics. The access token is held in JavaScript memory and sent as a bearer token; reloading the page requires signing in again. This avoids persistent browser token storage, but is not a substitute for a future HttpOnly-cookie/session design if persistent sessions are needed.

## Checks

```powershell
npm run typecheck
npm test
npm run build
```

API tests use mocked model operations for deterministic auth/resource behavior and do not require a running MongoDB. See [docs/architecture.md](docs/architecture.md) for request flows and persistence decisions.

## Current limitations

- Events remain pending; no HTTP webhook delivery, retry scheduling, queue, or background worker is implemented.
- Endpoint URL validation checks URL syntax and protocol. SSRF protections must be designed before a delivery worker is introduced.
- Browser authentication is in-memory and does not survive reloads.
