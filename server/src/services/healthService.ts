import mongoose from 'mongoose';

export type DatabaseStatus =
  | 'connected'
  | 'connecting'
  | 'disconnected'
  | 'disconnecting'
  | 'unknown';

export interface HealthReport {
  status: 'ok' | 'degraded';
  database: DatabaseStatus;
  httpStatus: 200 | 503;
}

export function getHealthReport(
  readyState = mongoose.connection.readyState
): HealthReport {
  const databaseStates: Record<number, DatabaseStatus> = {
    0: 'disconnected',
    1: 'connected',
    2: 'connecting',
    3: 'disconnecting'
  };
  const database = databaseStates[readyState] ?? 'unknown';
  const isConnected = database === 'connected';

  return {
    status: isConnected ? 'ok' : 'degraded',
    database,
    httpStatus: isConnected ? 200 : 503
  };
}