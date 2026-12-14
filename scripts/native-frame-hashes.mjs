// Render each native fixture named by the shared golden manifest.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';

import { parseJson } from './lib/contract-gate/json.mjs';

class NativeFrameFixtureError extends Error {}

const root = 'fixtures/render-everywhere';
const strictTextPrefix = join(root, 'strict-text') + sep;
const [, ...entries] = parseJson(readFileSync(join(root, 'frame-hashes.geordi.json'), 'utf8'));
const wanted = new Set(entries.map(entry => entry.id));
const fixtures = new Map();

function indexFixtures(directory) {
  for (const file of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, file.name);
    if (file.isDirectory()) {
      indexFixtures(path);
    } else if (file.isFile() && (file.name === 'fixture.json' ||
        (path.startsWith(strictTextPrefix) && file.name.endsWith('.strict-text.geordi.json')))) {
      const { id } = parseJson(readFileSync(path, 'utf8'));
      if (!wanted.has(id)) continue;
      if (fixtures.has(id)) throw new NativeFrameFixtureError(`Multiple native fixtures declare ${id}`);
      fixtures.set(id, basename(path) === 'fixture.json' ? dirname(path) : path);
    }
  }
}

indexFixtures(root);
const binary = resolve(process.env.CARGO_TARGET_DIR ?? 'target', 'debug/native-render-everywhere');
const evidence = process.env.GEORDI_FRAME_EVIDENCE;
if (evidence) mkdirSync(join(evidence, 'native'), { recursive: true });
for (const { id, hash } of entries) {
  const path = fixtures.get(id);
  if (!path) throw new NativeFrameFixtureError(`No native fixture declares ${id}`);
  const args = ['--frame-hash'];
  if (evidence) {
    const raw = join(evidence, 'native', encodeURIComponent(id) + '.rgba');
    rmSync(raw, { force: true });
    rmSync(raw + '.json', { force: true });
    args.push('--dump-unless', hash, raw);
  }
  execFileSync(binary, [...args, path], { stdio: 'inherit' });
}
