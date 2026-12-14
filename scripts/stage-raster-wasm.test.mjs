import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { stageRasterWasm } from './stage-raster-wasm.mjs';

test('publishes through the byte ceiling and rejects the first oversized byte', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'geordi-wasm-budget-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const source = join(directory, 'source.wasm');
  const output = pathToFileURL(join(directory, 'assets', 'raster.wasm'));
  const atBudget = Buffer.alloc(460_512);
  await writeFile(source, atBudget);
  await stageRasterWasm(source, output);
  assert.deepEqual(await readFile(output), atBudget);
  await writeFile(source, Buffer.alloc(460_513));
  await assert.rejects(stageRasterWasm(source, output), /460513 bytes, above the 460512-byte budget/u);
  assert.deepEqual(await readFile(output), atBudget);
});
