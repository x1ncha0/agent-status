import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { POWERSHELL } from '../common/powershell';
import { finishWinUpdate, pendingUpdate } from '../main/update-win';

const winOnly = { skip: process.platform !== 'win32' && 'needs Windows file locking' };

async function setup() {
  const dir = await mkdtemp(path.join(tmpdir(), 'agent-status-win-update-'));
  const target = path.join(dir, 'AgentStatus.exe');
  const source = path.join(dir, 'AgentStatus.update.exe');
  await writeFile(target, 'old');
  await writeFile(source, 'new');
  return { target, source };
}

/** Holds the file open without write/delete sharing, as the portable launcher does with its exe. */
function holdOpen(file: string, ms: number) {
  const script = `$f = [IO.File]::Open($env:HOLD_FILE, 'Open', 'Read', 'Read'); Start-Sleep -Milliseconds ${ms}; $f.Close()`;
  const child = spawn(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', script], {
    env: { ...process.env, HOLD_FILE: file },
    stdio: 'ignore',
  });
  return new Promise<typeof child>((resolve) => setTimeout(() => resolve(child), 1000));
}

test('pending update is read from the environment', () => {
  assert.equal(pendingUpdate({}), undefined);
  assert.deepEqual(
    pendingUpdate({
      AGENT_STATUS_UPDATE_TARGET: 'C:\\Apps\\AgentStatus.exe',
      AGENT_STATUS_UPDATE_WAIT: '12,x,-1,34',
    }),
    { target: 'C:\\Apps\\AgentStatus.exe', wait: [12, 34] },
  );
});

test('finish waits for the old process and the lock, copies, then launches', winOnly, async () => {
  const { target, source } = await setup();
  const holder = await holdOpen(target, 1500);
  let launched: string | undefined;
  let env: NodeJS.ProcessEnv | undefined;
  process.env.AGENT_STATUS_UPDATE_TARGET = target;
  const started = Date.now();
  const copied = await finishWinUpdate({ target, wait: [holder.pid!] }, source, {
    launch: (exe, e) => ((launched = exe), (env = e)),
  });
  delete process.env.AGENT_STATUS_UPDATE_TARGET;
  assert.equal(copied, true);
  assert.ok(Date.now() - started >= 300, 'Nothing is copied while the old exe is held');
  assert.equal(await readFile(target, 'utf8'), 'new');
  assert.equal(launched, target);
  assert.equal(
    env?.AGENT_STATUS_UPDATE_TARGET,
    undefined,
    'The relaunched app is not in finish mode',
  );
});

test('a copy that keeps failing launches the old exe untouched', winOnly, async () => {
  const { target, source } = await setup();
  const holder = await holdOpen(target, 3000);
  let launched: string | undefined;
  const copied = await finishWinUpdate({ target, wait: [] }, source, {
    timeoutMs: 500,
    launch: (exe) => (launched = exe),
  });
  holder.kill();
  assert.equal(copied, false);
  assert.equal(await readFile(target, 'utf8'), 'old');
  assert.equal(launched, target);
});
