import { connectToDatabase, disconnectFromDatabase } from './config/database.js';
import { createDeliveryWorker } from './services/deliveryWorkerService.js';

async function startWorker(): Promise<void> {
  await connectToDatabase();
  const worker = createDeliveryWorker();
  const runPromise = worker.loop.run();

  const shutdown = (): void => {
    worker.loop.stop();
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  try {
    await runPromise;
  } finally {
    process.off('SIGINT', shutdown);
    process.off('SIGTERM', shutdown);
    await disconnectFromDatabase();
  }
}

startWorker().catch((error: unknown) => {
  const errorName = error instanceof Error ? error.name : 'UnknownError';
  console.error(`HookRelay delivery worker stopped (${errorName}).`);
  process.exitCode = 1;
});
