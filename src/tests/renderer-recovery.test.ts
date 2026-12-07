import test from 'node:test';
import assert from 'node:assert/strict';
import { createRestartLimiter, shouldRecover } from '../main/renderer-recovery';

test('limiter allows a few restarts per window and refills after it passes', () => {
  let now = 0;
  const allow = createRestartLimiter(3, 60_000, () => now);
  assert.equal(allow(), true);
  assert.equal(allow(), true);
  assert.equal(allow(), true);
  assert.equal(allow(), false);
  now = 60_001;
  assert.equal(allow(), true);
});

test('recovers from crashes and OOM kills but not from a clean exit', () => {
  assert.equal(shouldRecover('oom'), true);
  assert.equal(shouldRecover('crashed'), true);
  assert.equal(shouldRecover('killed'), true);
  assert.equal(shouldRecover('clean-exit'), false);
});
