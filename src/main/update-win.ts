import { spawn } from 'node:child_process';
import { copyFile } from 'node:fs/promises';

// The portable launcher keeps its own exe open (without delete sharing) for as long as the app
// runs, so a running app cannot replace its exe. Instead the old app starts the downloaded exe
// in "finish" mode and quits; the new version waits for the old processes to exit, copies
// itself over the old exe, starts it and exits. No script host is involved.
const TARGET = 'AGENT_STATUS_UPDATE_TARGET';
const WAIT = 'AGENT_STATUS_UPDATE_WAIT';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const cleanEnv = (env: NodeJS.ProcessEnv) => {
  const next = { ...env };
  delete next[TARGET];
  delete next[WAIT];
  return next;
};

/** Runs the downloaded exe in finish mode; the caller must quit so every pid in `wait` exits. */
export function startWinUpdate(staged: string, target: string, wait: number[]): void {
  spawn(staged, [], {
    detached: true,
    stdio: 'ignore',
    env: { ...process.env, [TARGET]: target, [WAIT]: wait.join(',') },
  })
    .on('error', (error) => console.error('Update start failed:', error))
    .unref();
}

export interface PendingUpdate {
  target: string;
  wait: number[];
}

/** The update this process was started to finish, if any. */
export function pendingUpdate(env: NodeJS.ProcessEnv): PendingUpdate | undefined {
  const target = env[TARGET];
  if (!target) return undefined;
  const wait = (env[WAIT] ?? '')
    .split(',')
    .map(Number)
    .filter((pid) => Number.isSafeInteger(pid) && pid > 0);
  return { target, wait };
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
};

export interface FinishOptions {
  /** How long to wait for the old processes to exit, and then for the old exe to unlock. */
  timeoutMs?: number;
  launch?: (exe: string, env: NodeJS.ProcessEnv) => void;
}

const launchDetached = (exe: string, env: NodeJS.ProcessEnv) =>
  spawn(exe, [], { detached: true, stdio: 'ignore', env })
    .on('error', (error) => console.error('Relaunch failed:', error))
    .unref();

/**
 * Copies `source` (this new exe) over the old exe once the old app has exited, then starts
 * whichever exe is in place: the new one, or the untouched old one if the copy kept failing.
 */
export async function finishWinUpdate(
  update: PendingUpdate,
  source: string,
  { timeoutMs = 30000, launch = launchDetached }: FinishOptions = {},
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (update.wait.some(alive) && Date.now() < deadline) await sleep(100);
  let copied = false;
  const copyDeadline = Date.now() + timeoutMs;
  while (!copied) {
    try {
      await copyFile(source, update.target);
      copied = true;
    } catch (error) {
      if (Date.now() >= copyDeadline) {
        console.error('Update copy failed:', error);
        break;
      }
      await sleep(200);
    }
  }
  launch(update.target, cleanEnv(process.env));
  return copied;
}
