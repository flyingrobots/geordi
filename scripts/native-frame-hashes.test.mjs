import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { stringifyJson } from './lib/contract-gate/json.mjs';

const script = fileURLToPath(new URL('./native-frame-hashes.mjs', import.meta.url));

test('strict-text discovery uses the same subtree as the native fixture resolver', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'geordi-native-fixture-root-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const root = join(cwd, 'fixtures/render-everywhere');
  const sibling = join(root, 'strict-text-backup');
  mkdirSync(sibling, { recursive: true });
  const fixture = { id: 'new-label', hash: 'example-golden' };
  writeFileSync(join(root, 'frame-hashes.geordi.json'), stringifyJson(['geordi-frame-hash-manifest/1', fixture]));
  writeFileSync(join(sibling, 'copy.strict-text.geordi.json'), stringifyJson(fixture));

  const run = (evidence = '') => spawnSync(process.execPath, [script], { cwd, encoding: 'utf8', env: { ...process.env, GEORDI_FRAME_EVIDENCE: evidence, CARGO_TARGET_DIR: join(cwd, 'target') } });
  const missing = run();
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /No native fixture declares new-label/u);

  const nested = join(root, 'strict-text/new-family');
  mkdirSync(nested, { recursive: true });
  writeFileSync(join(nested, 'new.strict-text.geordi.json'), stringifyJson(fixture));
  // The stub prints its arguments, preserving the actual driver's process boundary.
  const debug = join(cwd, 'target/debug');
  mkdirSync(debug, { recursive: true });
  writeFileSync(join(debug, 'native-render-everywhere'), '#!/bin/sh\nprintf "%s\\n" "$@"\n', { mode: 0o755 });
  const found = run();
  assert.equal(found.status, 0, found.stderr);
  assert.equal(found.stdout, '--frame-hash\nfixtures/render-everywhere/strict-text/new-family/new.strict-text.geordi.json\n');

  const evidence = join(cwd, 'evidence');
  const raw = join(evidence, 'native/new-label.rgba');
  mkdirSync(join(evidence, 'native'), { recursive: true });
  writeFileSync(raw, 'previous mismatch');
  writeFileSync(raw + '.json', '{}');
  const noMismatch = run(evidence);
  assert.equal(noMismatch.status, 0, noMismatch.stderr);
  assert.ok(noMismatch.stdout.includes(`--dump-unless\nexample-golden\n${raw}\n`));
  assert.equal(existsSync(raw), false);
  assert.equal(existsSync(raw + '.json'), false);
});
