import type { Server } from 'node:http';
import { app } from './app.js';
import { connectToDatabase, disconnectFromDatabase } from './config/database.js';
import { env } from './config/env.js';

async function startServer(): Promise<void> {
  await connectToDatabase();
  const server = app.listen(env.PORT, () => {
    console.info(`HookRelay API listening on port ${env.PORT}.`);
  });

  const shutdown = (httpServer: Server): void => {
    httpServer.close((error) => {
      if (error) {
        console.error(`HTTP server shutdown failed (${error.name}).`);
        process.exitCode = 1;
      }

      void disconnectFromDatabase().catch((disconnectError: unknown) => {
        const errorName = disconnectError instanceof Error ? disconnectError.name : 'UnknownError';
        console.error(`MongoDB shutdown failed (${errorName}).`);
        process.exitCode = 1;
      });
    });
  };

  process.once('SIGINT', () => shutdown(server));
  process.once('SIGTERM', () => shutdown(server));
}

startServer().catch((error: unknown) => {
  const errorName = error instanceof Error ? error.name : 'UnknownError';
  console.error(`HookRelay failed to start (${errorName}). Check MongoDB connectivity and configuration.`);
  process.exitCode = 1;
});