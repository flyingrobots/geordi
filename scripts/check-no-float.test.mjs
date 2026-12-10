// Exercise the production lint configuration in an isolated source tree.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const workflow = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8');

test('CI applies raster Clippy restrictions to inferred float operations', () => {
  assert.match(workflow, /^\s+cargo clippy -p geordi-raster --all-targets -- -D warnings$/m);
});

test('implicit floating-point addition fails the raster Clippy policy', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'geordi-raster-lint-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = join(dir, 'src');
  mkdirSync(source);
  const lib = readFileSync(join(root, 'crates/geordi-raster/src/lib.rs'), 'utf8');
  writeFileSync(join(source, 'lib.rs'), lib + '\n/// Test probe.\npub fn offset(raw: i32) -> i32 { (0.5 + if raw > 0 { 1.5 } else { 2.5 }) as i32 }\n');
  cpSync(join(root, 'rust-toolchain.toml'), join(dir, 'rust-toolchain.toml'));
  writeFileSync(join(dir, 'Cargo.toml'), '[package]\nname="raster-lint-probe"\nversion="0.0.0"\nedition="2024"\n[dependencies]\nbunny-num="=0.6.0"\n');
  const result = spawnSync('cargo', ['clippy', '--offline', '--color=never'], { cwd: dir, encoding: 'utf8' });
  assert.equal(result.status, 101, result.stderr);
  assert.match(result.stderr, /error: floating-point arithmetic detected/);
});
