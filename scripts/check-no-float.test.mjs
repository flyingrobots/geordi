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
  assert.match(workflow, /^\s+cargo clippy -p geordi-raster --target wasm32-unknown-unknown -- -D warnings$/m);
});

test('implicit floating-point addition fails the raster Clippy policy', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'geordi-raster-lint-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = join(dir, 'src');
  cpSync(join(root, 'crates/geordi-raster/src'), source, { recursive: true });
  const lib = readFileSync(join(source, 'lib.rs'), 'utf8');
  const probe = 'pub fn offset(raw: i32) -> i32 { (0.5 + if raw > 0 { 1.5 } else { 2.5 }) as i32 }';
  cpSync(join(root, 'rust-toolchain.toml'), join(dir, 'rust-toolchain.toml'));
  const manifest = readFileSync(join(root, 'crates/geordi-raster/Cargo.toml'), 'utf8');
  const dependencies = manifest.split(/(?=^\[)/m).find((section) => /^\[dependencies\]\r?\n/.test(section));
  assert.ok(dependencies, 'expected the raster crate to declare its dependencies');
  writeFileSync(join(dir, 'Cargo.toml'), '[package]\nname="raster-lint-probe"\nversion="0.0.0"\nedition="2024"\n' + dependencies);
  for (const target of ['host', 'wasm32-unknown-unknown']) {
    const wasm = target === 'wasm32-unknown-unknown';
    const cfg = wasm ? '#[cfg(target_arch = "wasm32")]' : '#[cfg(not(target_arch = "wasm32"))]';
    writeFileSync(join(source, 'lib.rs'), [lib, cfg, '/// Test probe.', probe].join('\n'));
    const flags = wasm ? ['--target', target] : [];
    const result = spawnSync('cargo', ['clippy', '--offline', '--color=never', ...flags], {
      cwd: dir, encoding: 'utf8',
    });
    assert.equal(result.status, 101, result.stderr);
    assert.match(result.stderr, /error: floating-point arithmetic detected/);
  }
});

test('source scanner rejects a nested float declaration and identifies its location', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'geordi-raster-source-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'nested'));
  writeFileSync(join(dir, 'lib.rs'), [
    'pub const TABLE: [i32; 2] = [0x7f32, 0xff64];',
    'fn field(t: ((i32, i32),)) -> i32 { t.0.1 }',
    'pub const LABEL: &str = "f32"; // f64 is prose here',
  ].join('\n'));
  const scan = () => spawnSync(process.execPath, [join(root, 'scripts/check-no-float.mjs'), dir], {
    encoding: 'utf8',
  });
  const clean = scan();
  assert.equal(clean.status, 0, clean.stderr);
  for (const declaration of [
    'pub type Scalar = f32;',
    'pub type Scalar = f64;',
    'fn ordered() -> bool { let samples = [0.25, 1.0]; samples[0] < samples[1] }',
    'fn range() { let _ = 0..0.5; }',
    'const VALUE: _ = 1e-3;',
    'const VALUE: _ = 1f32;',
    'const VALUE: _ = 1_f64;',
    'macro_rules! probe { () => { 2.5 } }',
  ]) {
    writeFileSync(join(dir, 'nested', 'scalar.rs'), `// coordinates\n${declaration}\n`);
    const rejected = scan();
    assert.equal(rejected.status, 1, rejected.stderr);
    assert.match(rejected.stderr, /nested[/\\]scalar\.rs:2:/);
  }
});

test('compiled local type gate rejects target-specific inferred method returns', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'geordi-raster-inference-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'src'));
  const manifest = join(dir, 'Cargo.toml');
  writeFileSync(manifest, '[package]\nname="inference-probe"\nversion="0.0.0"\nedition="2024"\n');
  const lib = join(dir, 'src/lib.rs');
  const compare = 'pub fn ticks(value: core::time::Duration) -> u64 { value.as_secs() }';
  writeFileSync(lib, '#![no_std]\n' + compare);
  const lock = spawnSync('cargo', ['generate-lockfile', '--offline', '--manifest-path', manifest], { cwd: root });
  assert.equal(lock.status, 0, lock.stderr.toString());
  const inspect = () => spawnSync(process.execPath, [join(root, 'scripts/check-raster-mir.mjs'), manifest], {
    encoding: 'utf8',
  });
  const clean = inspect();
  assert.equal(clean.status, 0, clean.stderr);
  const inferred = compare.replace('as_secs()', 'as_secs_f64().to_bits()');
  writeFileSync(lib, [
    '#![no_std]',
    '#[cfg(not(target_arch="wasm32"))]', inferred.replace('ticks(', 'host_ticks('),
    '#[cfg(target_arch="wasm32")]', inferred.replace('ticks(', 'wasm_ticks('),
  ].join('\n'));
  const rejected = inspect();
  assert.equal(rejected.status, 1, rejected.stderr);
  assert.match(rejected.stderr, /host: fn host_ticks.*float-typed local/);
  assert.match(rejected.stderr, /wasm32-unknown-unknown: fn wasm_ticks.*float-typed local/);
  // Production contains only the integer control. Only unit-test compilation
  // exposes these float-returning methods to rustc.
  writeFileSync(lib, [
    '#![no_std]', compare,
    '#[cfg(all(test, not(target_arch="wasm32")))]',
    inferred.replace('ticks(', 'host_test_ticks('),
    '#[cfg(all(test, target_arch="wasm32"))]',
    inferred.replace('ticks(', 'wasm_test_ticks('),
  ].join('\n'));
  const rejectedTests = inspect();
  assert.equal(rejectedTests.status, 1, rejectedTests.stderr);
  assert.doesNotMatch(rejectedTests.stderr, /^(?:host|wasm32-unknown-unknown): .*float-typed local/m);
  assert.match(rejectedTests.stderr, /host unit tests: fn host_test_ticks.*float-typed local/);
  assert.match(rejectedTests.stderr, /wasm32-unknown-unknown unit tests: fn wasm_test_ticks.*float-typed local/);
});
