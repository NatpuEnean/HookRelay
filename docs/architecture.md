# HookRelay Architecture

## Overview

HookRelay is a modular monolith backed by MongoDB. The HTTP API and a future background worker will be separate processes built from the same server package and share models, configuration, and service code. The current phase implements authentication, endpoint management, and persisted event ingestion; webhook delivery and retry behavior remain unimplemented.

```text
React client (Vite) -- /api proxy --> Express API -- Mongoose --> MongoDB
                                           |
                                           +-- future: separately executable worker
```

## Component Responsibilities

- `client/`: React, TypeScript, React Router, Vite, API client, in-memory auth context, and responsive workspace pages.
- `server/src/config/`: validated environment configuration and MongoDB connection lifecycle.
- `server/src/models/`: Mongoose schemas, document validation, references, and indexes.
- `server/src/routes/`: API route composition and authentication boundaries.
- `server/src/controllers/`: HTTP request/response translation; business logic belongs in services.
- `server/src/services/`: authentication, endpoint, and event business logic and persistence.
- `server/src/middleware/`: bearer-token verification, request logging, request validation, 404 handling, and centralized errors.
- `server/src/validators/`: Zod request schemas and reusable validation middleware.
- `server/src/utils/`: security and framework-independent utilities, including AES-256-GCM endpoint-secret encryption.
- `server/src/workers/`: reserved for a later executable worker.
- `server/tests/`: focused API, validation, model, and utility tests. Model operations are mocked in workflow tests; MongoDB-specific indexes still require MongoDB integration verification when deployed.

## Collections and Relationships

| Collection | Fields and constraints | Relationships and indexes |
| --- | --- | --- |
| `users` | `name`, normalized `email`, `passwordHash`, timestamps. Email is required and unique; hash is excluded from default selection. | Parent of endpoints and events. |
| `endpoints` | `userId`, `name`, `url`, encrypted secret envelope (`iv`, `authTag`, `ciphertext`), `enabled`, optional `deletedAt`, timestamps. | `userId` references `users`; index by `userId`. Secret is excluded from default selection and JSON output. |
| `events` | `userId`, `endpointId`, `eventType`, JSON `payload`, `status`, optional `idempotencyKey`, `attemptCount`, `nextAttemptAt`, timestamps. | References `users` and `endpoints`. Unique partial compound index on `(userId, idempotencyKey)`; query indexes by endpoint/time and status/next-attempt time. |
| `deliveryattempts` | `eventId`, `endpointId`, `attemptNumber`, `status`, optional response status/body and error, `duration`, `attemptedAt`. | Unique `(eventId, attemptNumber)` and endpoint/time index. |

MongoDB references do not provide relational foreign-key enforcement. Services verify ownership and reference existence on resource operations. Endpoint deletion sets `enabled=false` and `deletedAt`, keeping the document available for historical events and delivery records. Active endpoint listing and mutation exclude deleted endpoints.

The idempotency key is unique per user, not globally. A partial index permits events without a key while preventing duplicate keys for a user. An event starts as `pending`, with `attemptCount=0` and `nextAttemptAt` set to creation time. No request path invokes webhook delivery.

## Authentication Flow

1. Registration validates name, email, and password with Zod; the email is trimmed/lowercased and the password is bcrypt-hashed before the unique user document is created.
2. The unique email index handles registration races. Duplicate-key failures return a stable 409 response; safe user DTOs omit the password hash.
3. Login loads the hash explicitly, compares with bcrypt, and issues an HS256 JWT with a `sub`, configured expiration, and environment-provided secret. Invalid credentials produce the same response regardless of whether the email exists.
4. Protected routes verify the bearer-token signature, algorithm, and expiration, validate the subject as an ObjectId, and attach its user ID to the request. Controllers do not accept client-supplied user IDs.
5. The frontend keeps the access token in memory and adds it to API requests. This avoids local/session storage exposure but means reloads require login; browser XSS prevention remains important.

`JWT_SECRET` must be at least 32 characters. `JWT_ACCESS_TOKEN_TTL_SECONDS` is a positive integer and defaults to 900 seconds.

## Endpoint Creation Flow

1. The endpoint route requires authentication and Zod validation. URLs must parse, use HTTP(S), and contain no embedded username/password.
2. The service generates 32 cryptographically random bytes and encodes them as a URL-safe secret.
3. The existing AES-256-GCM utility encrypts the secret with a random IV using `ENDPOINT_ENCRYPTION_KEY`; only the envelope is persisted.
4. Creation returns the plaintext secret in the one-time create response. List, get, update, and delete responses use explicit safe fields and cannot include the stored secret.
5. Every lookup and mutation includes the authenticated user ID. Delete is a soft deactivation so event history is retained.

URL checks here address syntax/protocol only. Before delivery is added, policy must also address SSRF, private/loopback destinations, DNS rebinding, redirects, and response limits.

## Event Ingestion and Retrieval Flow

1. The authenticated request is validated as a JSON object with event type, endpoint ObjectId, optional idempotency key, and JSON-compatible payload.
2. The service looks up an active endpoint with both the supplied endpoint ID and authenticated user ID. Missing/foreign endpoints return 404; disabled endpoints return 409.
3. The service persists an event with the authenticated user ID, `pending` status, zero attempts, and `nextAttemptAt=now`. The compound idempotency index enforces per-user uniqueness; duplicate key errors return 409.
4. Only after MongoDB creation succeeds does the API return the event. The API does not deliver it or mark it processed.
5. List queries combine filters with the authenticated user ID, use creation-date sort and bounded pagination, and count within the same owner scope. Detail reads include safe endpoint metadata and retain access to endpoints deactivated after event creation.

## Request Lifecycle

1. Express disables framework identification and installs bounded JSON parsing and request logging. Logs omit URLs, headers, and bodies to avoid accidental secret disclosure.
2. `/api` routes apply public auth endpoints or bearer-token middleware for protected resources. Zod schemas validate bodies and query/path identifiers.
3. Controllers translate HTTP input and output and delegate application logic to services.
4. Services interact with Mongoose models. The health service reports whether MongoDB is connected, connecting, or disconnected.
5. Unknown routes become the standard 404 API error. Validation, application, and database errors are normalized by the final error middleware; unexpected errors return a generic message without stack traces.

`GET /api/health` returns application status and database connectivity without exposing connection strings, environment values, or sensitive configuration. A non-connected database produces a degraded response and HTTP 503.

## Planned Worker Architecture

In a later phase, a worker entrypoint will initialize the same validated configuration and MongoDB connection, claim eligible events, invoke a delivery service, and persist each attempt. The worker will run as a separate Node process from the API while sharing the modular monolith's code. Delivery locking, retry scheduling, concurrency, URL safety, and idempotent downstream delivery must be designed before that implementation. No queue broker or Redis dependency is planned.

## Decisions and Trade-offs

- A modular monolith keeps deployment and local setup simple while separating HTTP and background execution boundaries.
- Mongoose schemas provide document validation and indexes close to persistence. Cross-document ownership rules remain service responsibilities.
- Bcrypt uses a cost factor of 12. Password validation caps input at bcrypt's 72-byte limit.
- Endpoint secrets use AES-256-GCM and a dedicated 32-byte environment key. Losing or rotating the key without migration makes stored secrets undecryptable; key rotation needs an explicit procedure.
- JWTs are short-lived access credentials. No refresh token or persistent browser storage is implemented in this phase.
- The frontend proxy avoids development CORS configuration. Deployments should serve the API under the same origin or set `VITE_API_URL` to the API's `/api` base.
- Request logs omit request URLs and payloads, and endpoint secrets are excluded from model serialization. Future delivery code must also avoid logging decrypted secrets.
- Response bodies are length-limited in the model because delivery responses can be large or sensitive. Retention and redaction policy remain future decisions.
