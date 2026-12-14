import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const launcher = fileURLToPath(new URL('./dev', import.meta.url));

test('the guarded command retains Bash builtins, argv boundaries, stdin and its job limit', (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'geordi-dev-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const runner = join(temp, 'runner');
  // Exercise the same command lookup as devrun's Bash "$@" without accessing Docker.
  writeFileSync(runner, '#!/bin/bash\nwhile [[ "$1" != -- ]]; do shift; done\nshift\n"$@"\n', { mode: 0o755 });
  const run = (...command) => spawnSync(launcher, ['--', ...command], {
    cwd: temp, env: { ...process.env, DEVRUN: runner }, input: 'input line\n', encoding: 'utf8',
  });
  const builtin = run('shopt', '-s', 'nullglob');
  assert.equal(builtin.status, 0, builtin.stderr);
  const result = run('bash', '-c', 'read -r line; printf "%s\\n" "$CARGO_BUILD_JOBS" "$line" "$@"', 'check', '', 'one two', '$(false)');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '2\ninput line\n\none two\n$(false)\n');
});
