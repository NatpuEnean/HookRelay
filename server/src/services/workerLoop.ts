export interface WorkerLoop {
  run(): Promise<void>;
  stop(): void;
}

export interface WorkerLoopOptions {
  pollIntervalMs: number;
  processNext: () => Promise<boolean>;
  wait?: (milliseconds: number) => Promise<void>;
  onError?: (error: unknown) => void;
}

export function createWorkerLoop(options: WorkerLoopOptions): WorkerLoop {
  let stopping = false;
  let running: Promise<void> | null = null;
  let wakeWait: (() => void) | null = null;
  const onError =
    options.onError ??
    ((error: unknown) => {
      const errorName = error instanceof Error ? error.name : 'UnknownError';
      console.error(`Delivery worker iteration failed (${errorName}).`);
    });

  const waitForNextPoll = (): Promise<void> =>
    new Promise((resolve, reject) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (): void => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        wakeWait = null;
        resolve();
      };
      const fail = (error: unknown): void => {
        if (settled) return;
        settled = true;
        wakeWait = null;
        reject(error);
      };

      wakeWait = finish;
      if (options.wait) {
        options.wait(options.pollIntervalMs).then(finish, fail);
      } else {
        timer = setTimeout(finish, options.pollIntervalMs);
      }
    });

  return {
    run(): Promise<void> {
      if (running) return running;
      stopping = false;
      running = (async () => {
        while (!stopping) {
          let processed = false;
          try {
            processed = await options.processNext();
          } catch (error) {
            onError(error);
          }
          if (!processed && !stopping) await waitForNextPoll();
        }
      })().finally(() => {
        running = null;
      });
      return running;
    },
    stop(): void {
      stopping = true;
      wakeWait?.();
    }
  };
}
