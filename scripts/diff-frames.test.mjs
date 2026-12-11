import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { diffFrames } from './diff-frames.mjs';
import { parseJson, stringifyJson } from './lib/contract-gate/json.mjs';

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'geordi-frame-diff-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  async function frame(name, width, height, bytes) {
    const path = join(directory, name + '.rgba');
    await writeFile(path, Buffer.from(bytes));
    await writeFile(path + '.json', stringifyJson({ width, height }));
    return path;
  }
  return { directory, frame };
}

test('one alpha-only difference yields its exact row-major position, count, and red image pixel', async t => {
  const { directory, frame } = await fixture(t);
  const a = Buffer.alloc(16);
  const b = Buffer.from(a);
  b[11] = 1;
  const native = await frame('native', 2, 2, a);
  const browser = await frame('browser', 2, 2, b);
  const report = await diffFrames(native, browser, directory);
  assert.equal(report.differentPixels, 1);
  assert.deepEqual(report.firstDifference, { x: 0, y: 1, native: [0, 0, 0, 0], browser: [0, 0, 0, 1] });
  assert.deepEqual(parseJson(await readFile(join(directory, 'diff.json'), 'utf8')), report);
  const svg = await readFile(join(directory, 'diff.svg'), 'utf8');
  assert.match(svg, /<g fill="red">\s*<rect x="0" y="1" width="1" height="1"\/>\s*<\/g>/u);
});

test('different shapes compare only pixels present in at least one frame', async t => {
  const { directory, frame } = await fixture(t);
  const a = await frame('native', 1, 2, Buffer.alloc(8));
  const b = await frame('browser', 2, 1, Buffer.alloc(8));
  const report = await diffFrames(a, b, directory);
  assert.equal(report.differentPixels, 2);
  assert.deepEqual(report.firstDifference, { x: 1, y: 0, native: null, browser: [0, 0, 0, 0] });
  assert.equal((await diffFrames(a, a, directory)).firstDifference, null);
  const short = await frame('short', 1, 2, Buffer.alloc(7));
  await assert.rejects(diffFrames(short, b, directory), /Invalid RGBA8/u);
});

test('thin perpendicular frames produce a sparse image without allocating their enclosing rectangle', async t => {
  const { directory, frame } = await fixture(t);
  const length = 16_384;
  const horizontal = await frame('native', length, 1, Buffer.alloc(length * 4));
  const vertical = await frame('browser', 1, length, Buffer.alloc(length * 4));
  const report = await diffFrames(horizontal, vertical, directory);
  assert.equal(report.differentPixels, 2 * (length - 1));
  assert.ok((await readFile(join(directory, 'diff.svg'))).length < 1_000_000);
});
