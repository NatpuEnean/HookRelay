# HookRelay Architecture

## Overview

HookRelay is a modular monolith backed by MongoDB. The Express API persists authenticated user events and returns without waiting for external HTTP. One or more separately executable Node workers poll the same database and coordinate using atomic document updates and expiring leases. MongoDB is the only queue/coordination dependency; there is no Redis, BullMQ, or broker.

```text
React client (Vite) -- /api proxy --> Express API -- Mongoose --> MongoDB
                                                               ^
                                                               |
                                             standalone delivery worker(s)
                                                               |
                                                               v
                                                     registered HTTP endpoint
```

## Component Responsibilities

- `client/`: React, TypeScript, React Router, API client, in-memory auth context, and responsive workspace pages.
- `server/src/config/`: validated environment configuration and MongoDB connection lifecycle.
- `server/src/models/`: persistence schemas and indexes for users, endpoints, events, and delivery attempts.
- `server/src/routes/`: API composition and auth boundaries.
- `server/src/controllers/`: HTTP request/response translation.
- `server/src/services/`: authentication, endpoint/event persistence, event claiming, delivery, retry and worker-loop behavior.
- `server/src/middleware/`: bearer-token verification, request logging, validation, 404 handling, and centralized errors.
- `server/src/validators/`: Zod request schemas.
- `server/src/utils/`: AES-256-GCM secret encryption and HMAC delivery signing/verification.
- `server/src/worker.ts`: standalone worker entrypoint; it does not initialize Express.
- `server/tests/`: API tests, worker/service tests, controlled loopback HTTP tests, and destination-policy tests.

## Collections and Indexes

| Collection | Fields and constraints | Relationships and indexes |
| --- | --- | --- |
| `users` | `name`, normalized `email`, bcrypt `passwordHash`, timestamps. Email is unique; password hash is excluded from default selection. | Parent of endpoints and events. |
| `endpoints` | `userId`, `name`, `url`, encrypted AES-GCM secret envelope, `enabled`, `paused`, optional `deletedAt`, timestamps. | User reference and user index. Secret is excluded from selection and JSON. |
| `events` | `userId`, `endpointId`, `eventType`, JSON payload, status, idempotency key, attempt count, next attempt time, worker lock/lease, last error, optional replay relationship/initiator/time, timestamps. | Unique partial `(userId,idempotencyKey)` index; endpoint/time, status/next-attempt, status/lease, replay relationship, and owner/time/status indexes. |
| `deliveryattempts` | Event/endpoint references, unique attempt number per event, `started`/`succeeded`/`failed` status, response status/body, safe error, retry decision/time, duration, and attempted time. | Unique `(eventId,attemptNumber)` and endpoint/time index. |
| `endpointtests` | User/endpoint references, success/failure, HTTP status, safe error, duration, and test timestamp. | User/time and endpoint/time indexes; independent from production events and attempts. |

Endpoint deletion is a soft deactivation: `enabled=false` and `deletedAt` are set so existing events retain their endpoint metadata. MongoDB references are not foreign keys; services check endpoint existence and state before delivery.

## Authentication and API Flow

1. Registration validates fields, normalizes email, bcrypt-hashes the password, and persists the unique user.
2. Login compares the hash and issues an HS256 access JWT with a configured secret and expiration.
3. Protected routes verify the bearer token and derive user identity from its `sub`; resource APIs do not trust user IDs in request bodies.
4. Event ingestion verifies endpoint ownership and enabled state, then persists a `pending` event with `attemptCount=0` and `nextAttemptAt=now`. Paused-but-enabled endpoints accept events and hold them until resume. Ingestion responds after MongoDB persistence and never performs external HTTP.
5. Event list/detail queries always include the authenticated user scope.

The browser stores the access token in memory, so a page reload requires a new login. No refresh-token flow is implemented.

## Event State Machine

```text
pending  ──atomic claim──> processing ──2xx response────────> delivered
                                │
                                ├──endpoint paused──────────> paused ──resume──> pending
                                ├──retryable failure────────> retrying
                                │                                  │
                                └──permanent/exhausted────────> failed
                                                                   ^
                      retrying ──due atomic claim──> processing ───┘
```

Valid application transitions are:

- `pending → processing`
- `processing → paused`
- `paused → pending`
- `retrying → processing`
- `processing → delivered`
- `processing → retrying`
- `processing → failed`

`claimNextEvent` only selects due `pending`/`retrying` documents. It uses `findOneAndUpdate` with the eligible status and due-time conditions, sets `lockedBy`, `lockedAt`, and `leaseExpiresAt`, and returns the claimed document. Because the status changes atomically, concurrent workers cannot successfully claim the same unexpired event. Queries use MongoDB's single-document atomicity; no distributed lock service is needed.

The claim lease is longer than the configured DNS and HTTP request timeout budgets. Every final state update is conditional on both `status=processing` and the current `lockedBy`, preventing a stale worker from overwriting a later claim. The worker polls again after the configured idle interval rather than creating one timer per event.

## Attempt, Delivery, and Crash Recovery

1. After claim, the worker loads the endpoint including its excluded secret. Missing/disabled endpoints and undecryptable secrets are terminal failures without an HTTP attempt. A paused endpoint moves the event to `paused` without creating an attempt; resume makes paused events due again.
2. It validates the destination and resolves DNS. A transient DNS failure is counted and recorded as a retryable delivery attempt; an unsafe address is a terminal rejection before network access.
3. Immediately before a network delivery attempt, an owner/lease-conditional event update increments `attemptCount`. A unique `(eventId,attemptNumber)` `DeliveryAttempt` is written as `started` before sending.
4. The worker serializes the request body once, signs those exact bytes, and sends a direct HTTP(S) POST to the validated pinned address. 2xx is success. HTTP 4xx/5xx, request/connection errors, timeouts, and DNS lookup failures retry. Redirects are not followed and are terminal failures.
5. The attempt result (including a response body bounded by `DELIVERY_RESPONSE_BODY_MAX_BYTES`) is persisted before the corresponding event transition. Retryable failures save `retryAt` and then transition the event to `retrying` with `nextAttemptAt`; exhausted/permanent failures transition to `failed`.
6. If a process crashes, a later worker atomically takes over an expired `processing` lease. It reconciles the most recent attempt: recorded success completes the event; recorded failure reapplies its saved retry decision; an unresolved `started` or missing attempt is recorded as an unknown failed attempt and scheduled for retry. A crash before any attempt began makes the event due again.

The worker loop handles transient database errors by logging only the error class and continuing after a poll delay. A crashed worker does not hold a permanent lock. SIGINT/SIGTERM stop new claims and allow the in-flight delivery to finish before MongoDB disconnects.

### At-least-once, not exactly-once

Exactly-once delivery cannot be guaranteed across MongoDB and an arbitrary HTTP receiver without a shared transaction protocol. The receiver may commit its side effect, then the response may be lost or the worker may crash before persisting success. The worker must retry the unknown result, which may repeat the POST. `X-HookRelay-Event-Id` and body `id` are stable; receivers should atomically deduplicate by this ID with their side effect.

### Manual replay semantics

Replay does not rewrite the original event, status, payload, or attempts. `POST /api/events/:id/replay` creates a new queued Event execution linked with `replayOf`, `sourceEventId`, `replayInitiatedBy`, and `replayInitiatedAt`. A conditional update reserves the original event while this execution is pending, processing, or retrying; terminal completion releases that reservation. A later replay is permitted once the active execution is terminal. If a process stops after reserving but before creating the execution, the five-minute reservation expiry allows a later request to clear the orphaned reservation.

The replay execution has its own MongoDB `_id` and attempt numbering, but the outgoing payload ID and `X-HookRelay-Event-Id` remain the original event ID. The attempts endpoint for either the original or a replay execution returns history across all linked executions. It omits remote response bodies to avoid exposing data returned by an endpoint.

### Dashboard aggregation definitions

`GET /api/dashboard` uses server-side MongoDB aggregation pipelines; the client does not calculate statistics from list pagination. The trailing 30-day window is measured from event `createdAt` for state counts and attempt `attemptedAt` for latency/activity. Replay execution documents are excluded from logical event counts. `total` is the sum of current status counts for original events in the window; `delivered`, `failed`, `pending`, `retrying`, `paused`, and `processing` are current-state counts. Success rate is `delivered / (delivered + failed)` and is zero if there are no terminal events. Average latency is the rounded arithmetic mean of successful-attempt durations in milliseconds, including replay attempts. Endpoint totals include currently active/non-deleted endpoints; enabled is a subset. Recent activity returns up to 12 user-owned attempts in the same 30-day attempt window, without payload or response body.

### Endpoint controls and test delivery

Endpoint pause/resume uses a persisted `paused` flag separate from `enabled`. Pause moves queued pending/retrying events to `paused`; resume makes them pending and due. Disabling rejects new event ingestion and fails already-paused events. The worker checks endpoint state before resolving and sending; an already-transmitted HTTP request is not cancellable and may finish after a pause. Endpoint tests are not production events: the API generates a test UUID and `hookrelay.endpoint.test` type, signs the exact body, applies the normal SSRF resolver and pinned HTTP transport, and stores the result in `endpointtests`. The endpoint owner receives the real HTTP result or a sanitized transport/policy error.

## Retry Policy

For attempt number `n`, the exponential base is:

```text
base = min(maxDelay, initialDelay × 2^(n - 1))
delay = min(maxDelay, floor(base × (1 - jitter + 2 × jitter × random())))
```

`nextAttemptAt` is persisted in MongoDB. The default maximum is five counted attempts; initial delay, maximum delay, jitter ratio, poll interval, and timeouts are environment-configurable. The last configured attempt transitions to `failed` rather than scheduling another retry. Reducing the maximum at runtime is not dynamic; configuration is read at process startup.

## HMAC Request Signing

The worker uses a decrypted endpoint secret only in memory. It creates a Unix-seconds timestamp and signs:

```text
HMAC-SHA256(secret, timestamp + "." + rawRequestBody)
```

The header format is `sha256=<lowercase hex digest>`. The exact JSON string passed to the HTTP client is the string signed. Headers include `X-HookRelay-Event-Id`, `X-HookRelay-Event-Type`, `X-HookRelay-Timestamp`, and `X-HookRelay-Signature`. The exported `verifyDeliverySignature` utility uses `timingSafeEqual`; receiving services should verify the raw, unparsed request bytes and enforce a timestamp freshness window to limit replay.

## SSRF Controls and Boundaries

The transport accepts only credential-free HTTP(S) URLs. It rejects localhost/local-only hostnames and checks **every** resolved address against IPv4 and IPv6 public-unicast policy, including loopback, private, link-local, carrier-grade NAT, reserved, mapped/translation, and cloud metadata ranges. Mixed public/private DNS answers are rejected.

After validation, the native HTTP(S) request uses the selected vetted address as its actual `hostname`, not the original DNS name. It preserves the original `Host` header and, for DNS-name HTTPS destinations, original TLS SNI and certificate verification. This avoids a second DNS lookup between validation and connect (the DNS-rebinding window). The native client does not follow redirects, so an endpoint cannot redirect a request to a private address.

This is not a claim that SSRF risk is eliminated. Address registries and cloud-provider ranges evolve; the range policy needs maintenance and deployment egress firewalls should independently restrict internal destinations. `dns.lookup` is raced against a timeout but the operating-system lookup itself cannot be cancelled; a late lookup result is never used to open a socket. The implementation and tests do not cover every network topology, proxy, tunnel, or future special-use range.

## Worker Operations and Configuration

The worker is a separate process that shares the API's MongoDB/configuration:

```powershell
npm run dev:worker
npm run build
npm run start:worker
```

Environment variables controlling the worker and delivery include `WORKER_POLL_INTERVAL_MS`, `WORKER_LEASE_MS`, `DELIVERY_DNS_TIMEOUT_MS`, `DELIVERY_CONNECTION_TIMEOUT_MS`, `DELIVERY_REQUEST_TIMEOUT_MS`, `DELIVERY_MAX_ATTEMPTS`, `DELIVERY_INITIAL_DELAY_MS`, `DELIVERY_MAX_DELAY_MS`, `DELIVERY_RETRY_JITTER_RATIO`, and `DELIVERY_RESPONSE_BODY_MAX_BYTES`. Defaults and accepted bounds are listed in the root README and `server/.env.example`.

Tests use model mocks for claim/transition/failure behavior, controlled resolver results for SSRF policy, and loopback HTTP servers for transport/timeouts/redirect behavior. They make no requests to third-party services. A live MongoDB replica-set test with multiple worker processes remains necessary to verify the configured deployment topology and indexes.

## Security Model

- Authentication hashes passwords with bcrypt and verifies short-lived HS256 JWTs. User IDs come from the verified token; resource queries include that owner ID.
- Endpoint secrets use AES-256-GCM with a separate 32-byte key; secrets are excluded from default Mongoose selection and JSON serialization. Event-attempt responses omit remote response bodies.
- JSON request bodies are capped at 1 MiB and request shapes are validated with strict Zod schemas. Process-local rate limits cover API traffic, registration, login, and endpoint tests.
- CORS origins are disabled unless explicitly allowlisted via `CORS_ORIGINS`. `TRUST_PROXY_HOPS` must match trusted infrastructure and should not trust arbitrary client-forwarded headers.
- Request logs include method, status, and response time only. Centralized errors omit stack traces and raw database errors.
- SSRF restrictions run for every send, check every resolved address, pin the chosen IP, and reject redirects. Deployment-level egress rules are still required.

Rate-limit state is in-process and does not coordinate across API replicas. Use a shared edge limiter when scaling horizontally. CORS is a browser policy, not authentication; every protected API request still requires a valid bearer token.

## Existing Design Decisions

- Mongoose keeps schemas and indexes close to persistence; ownership and valid state changes stay in services.
- Endpoint secrets are encrypted with AES-256-GCM and a dedicated 32-byte environment key. Losing or rotating the key without migration makes stored secrets undecryptable.
- Request logs omit URLs, headers, and bodies. Worker logs omit secrets, payloads, and endpoint response bodies.
- Endpoint URL SSRF validation belongs in the worker immediately before delivery, not only in endpoint creation, because DNS can change after registration.
- Replay is implemented as a linked execution; refresh-token flow, queue broker, and exactly-once guarantee are not implemented.
