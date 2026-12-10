// Inspect the pinned compiler's local variable types for native and Wasm library builds and unit tests.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

class RasterMirError extends Error {}

const workspace = fileURLToPath(new URL('../', import.meta.url));
const manifest = resolve(process.argv[2] ?? join(workspace, 'crates/geordi-raster/Cargo.toml'));
const output = mkdtempSync(join(tmpdir(), 'geordi-raster-mir-'));

function inspect(target, profile) {
  const label = profile === 'test' ? `${target} unit tests` : target;
  const path = join(output, `${target}-${profile}.mir`);
  const flags = target === 'host' ? [] : ['--target', target];
  const result = spawnSync('cargo', ['rustc', '--locked', '--manifest-path', manifest, '--lib',
    '--profile', profile, ...flags, '--', '-C', 'opt-level=0', `--emit=mir=${path}`], { cwd: workspace, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new RasterMirError(`could not emit raster MIR for ${label}`);
  // rustc's textual MIR format is version-specific. The conformance probe
  // checks its local declarations with the same compiler on both targets.
  let body = '';
  let sawLocal = false;
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (/^\S.*\{$/.test(line)) body = line.trimEnd().slice(0, -2);
    const local = /^\s*let (?:mut )?(_\d+): (.+);$/.exec(line);
    if (!local) continue;
    sawLocal = true;
    const [, variable, type] = local;
    if (/\bf(?:32|64)\b/.test(type)) {
      process.stderr.write(`${label}: ${body}: float-typed local ${variable}: ${type}\n`);
      process.exitCode = 1;
    }
  }
  if (!sawLocal) throw new RasterMirError(`no raster MIR local declarations recognized for ${label}`);
}

try {
  for (const target of ['host', 'wasm32-unknown-unknown']) {
    inspect(target, 'dev');
    inspect(target, 'test');
  }
} finally {
  rmSync(output, { recursive: true, force: true });
}
