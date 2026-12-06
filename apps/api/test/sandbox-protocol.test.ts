import './_env';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SANDBOX_LIMITS, SandboxCommand } from '@safe-qr/shared';
import { createLineSplitter, parseSandboxLine } from '../src/sandbox/run';

test('SandboxCommand accepts start, the 3 read-only actions and done', () => {
  const ok: unknown[] = [
    { type: 'start', url: 'https://example.com/', blockedRanges: { v4: ['10.0.0.0/8'], v6: [] } },
    { type: 'action', id: 1, action: 'scroll', direction: 'down' },
    { type: 'action', id: 2, action: 'screenshot' },
    { type: 'action', id: 3, action: 'find_inputs' },
    { type: 'done' },
  ];
  for (const c of ok) assert.equal(SandboxCommand.safeParse(c).success, true, JSON.stringify(c));
});

test('SandboxCommand refuses anything that could navigate, type or carry extra data', () => {
  const bad: unknown[] = [
    { type: 'action', id: 1, action: 'goto', url: 'https://example.com' },
    { type: 'action', id: 1, action: 'click', selector: 'a' },
    { type: 'action', id: 1, action: 'type', text: 'hunter2' },
    { type: 'action', id: 1, action: 'scroll', direction: 'down', text: 'x' },
    { type: 'action', id: 1, action: 'scroll', direction: 'left' },
    { type: 'action', id: 0, action: 'screenshot' },
    { type: 'start', url: 'javascript:alert(1)', blockedRanges: { v4: [], v6: [] } },
    { type: 'done', now: true },
  ];
  for (const c of bad) assert.equal(SandboxCommand.safeParse(c).success, false, JSON.stringify(c));
});

test('parseSandboxLine: valid events pass, junk and oversized lines do not', () => {
  assert.equal(parseSandboxLine('hello'), null);
  assert.equal(parseSandboxLine('{"type":"shell","cmd":"rm -rf /"}'), null);
  const result = parseSandboxLine(JSON.stringify({ type: 'action_result', id: 2, ok: true, inputs: [{ type: 'password', name: 'pass', autocomplete: '' }] }));
  assert.equal(result && result !== 'oversized' ? result.type : null, 'action_result');
  const bigFrame = JSON.stringify({ type: 'frame', data: 'A'.repeat(SANDBOX_LIMITS.frameChars + 4) });
  assert.equal(parseSandboxLine(bigFrame), null);
});

test('createLineSplitter rejoins split lines and drops over-long ones without buffering them', () => {
  const lines: string[] = [];
  let oversized = 0;
  const s = createLineSplitter((l) => lines.push(l), () => oversized++);
  s.push('ab');
  s.push('c\nd');
  s.push('x'.repeat(SANDBOX_LIMITS.screenshotChars + 5_000));
  s.push('\nok\n');
  s.end();
  assert.deepEqual(lines, ['abc', 'ok']);
  assert.equal(oversized, 1);
});
