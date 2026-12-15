import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

describe('environment configuration', () => {
  it('rejects the example JWT placeholder during startup', () => {
    const result = spawnSync(
      process.execPath,
      ['--import', 'tsx', '--input-type=module', '-e', "await import('./src/config/env.ts')"],
      {
        cwd: process.cwd(),
        encoding: 'utf8',
        env: {
          ...process.env,
          NODE_ENV: 'production',
          JWT_SECRET: 'replace-with-a-random-secret-at-least-32-characters'
        }
      }
    );

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('example placeholder');
  });
});
