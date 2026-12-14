# Delivery Worker

The worker is an independent Node process. Its entrypoint is `server/src/worker.ts`; it connects to MongoDB, polls due events, atomically claims work, delivers pending events, and handles SIGINT/SIGTERM by stopping new claims and waiting for in-flight work.

Run it during development with `npm run dev:worker`. For production, build first with `npm run build`, then run `npm run start:worker` from the repository root.

The worker uses expiring MongoDB leases and persisted `nextAttemptAt` values; it does not depend on Redis or an external queue. State transitions, retries, HMAC signing, SSRF controls, and at-least-once delivery semantics are detailed in [the architecture overview](../../../docs/architecture.md#worker-operations-and-configuration).
