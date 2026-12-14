import { randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import { claimNextEvent } from './eventClaimService.js';
import { processClaimedEvent } from './deliveryService.js';
import { createWorkerLoop } from './workerLoop.js';

export function createDeliveryWorker() {
  const workerId = randomUUID();
  return {
    workerId,
    loop: createWorkerLoop({
      pollIntervalMs: env.WORKER_POLL_INTERVAL_MS,
      processNext: async () => {
        const event = await claimNextEvent(workerId);
        if (!event) return false;
        await processClaimedEvent(event, workerId);
        return true;
      }
    })
  };
}
