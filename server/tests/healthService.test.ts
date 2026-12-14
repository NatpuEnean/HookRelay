import { describe, expect, it } from 'vitest';
import { getHealthReport } from '../src/services/healthService.js';

describe('getHealthReport', () => {
  it('reports healthy status only for an established database connection', () => {
    expect(getHealthReport(1)).toEqual({
      status: 'ok',
      database: 'connected',
      httpStatus: 200
    });
    expect(getHealthReport(2)).toMatchObject({ status: 'degraded', database: 'connecting' });
  });
});