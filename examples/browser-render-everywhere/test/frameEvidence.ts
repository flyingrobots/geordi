import { expect, type Locator, type TestInfo } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalJsonPort, type JsonObject, type JsonValue } from '@flyingrobots/geordi-core';
import type { CanonicalFrameCanvas } from '../src/rectangleWasm.js';

class MissingGoldenFrameError extends Error {}

interface GoldenFrame {
  id: string;
  width: number;
  height: number;
  hash: string;
}

export function goldenFor(id: string): GoldenFrame {
  const path = new URL('../../../fixtures/render-everywhere/frame-hashes.geordi.json', import.meta.url);
  const manifest = canonicalJsonPort.parse(readFileSync(path, 'utf8'));
  if (Array.isArray(manifest)) {
    for (const value of manifest as readonly JsonValue[]) {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) continue;
      const { id: key, hash, width, height } = value as JsonObject;
      if (key === id && typeof hash === 'string' && typeof width === 'number' && typeof height === 'number') {
        return { id, hash, width, height };
      }
    }
  }
  throw new MissingGoldenFrameError(id);
}

export function prepareFrameEvidence(id: string, browserName: string, testInfo: TestInfo): string {
  const { GEORDI_FRAME_EVIDENCE: evidence } = process.env;
  const directory = evidence ? join(evidence, browserName, encodeURIComponent(id)) : testInfo.outputPath('frame-diff');
  if (evidence) {
    for (const file of ['browser.rgba', 'browser.rgba.json', 'native.rgba', 'native.rgba.json', 'diff.json', 'diff.svg']) {
      rmSync(join(directory, file), { force: true });
    }
  }
  return directory;
}

export async function expectCanonicalFrame(
  canvas: Locator,
  golden: GoldenFrame,
  fixturePath: string,
  directory: string,
  testInfo: TestInfo,
): Promise<void> {
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  const { GEORDI_FRAME_EVIDENCE: evidence } = process.env;
  const nativeMismatch = evidence && join(evidence, 'native', encodeURIComponent(golden.id) + '.rgba');
  await expect(canvas).toHaveAttribute('data-frame-hash', /^sha256:[0-9a-f]{64}$/u);
  const actualHash = await canvas.getAttribute('data-frame-hash');
  if (actualHash !== golden.hash || (nativeMismatch && existsSync(nativeMismatch))) {
    testInfo.setTimeout(testInfo.timeout + 120_000);
    mkdirSync(directory, { recursive: true });
    const browser = join(directory, 'browser.rgba');
    const native = join(directory, 'native.rgba');
    const captured = await canvas.evaluate(element => {
      const frame = element as CanonicalFrameCanvas;
      const rgba = frame.copyCanonicalRgba();
      let binary = '';
      for (let offset = 0; offset < rgba.length; offset += 8192) {
        binary += String.fromCharCode(...rgba.subarray(offset, offset + 8192));
      }
      return { encoded: btoa(binary), width: frame.width, height: frame.height };
    });
    writeFileSync(browser, Buffer.from(captured.encoded, 'base64'));
    writeFileSync(browser + '.json', canonicalJsonPort.stringify({
      id: golden.id, width: captured.width, height: captured.height, hash: actualHash,
      expectedHash: golden.hash,
    }));
    if (nativeMismatch && existsSync(nativeMismatch)) {
      copyFileSync(nativeMismatch, native);
      copyFileSync(nativeMismatch + '.json', native + '.json');
    } else {
      execFileSync('cargo', ['run', '--quiet', '--locked', '-p', 'native-render-everywhere', '--',
        '--frame-hash', '--dump-unless', '-', native, fixturePath], { cwd: root });
    }
    const report = execFileSync(process.execPath, [join(root, 'scripts/diff-frames.mjs'), native, browser, directory],
      { encoding: 'utf8' });
    expect(actualHash, `Frame evidence: ${directory}\n${report}`).toBe(golden.hash);
    // A native-only mismatch also fails this parity comparison.
    expect(nativeMismatch && existsSync(nativeMismatch), report).toBeFalsy();
  }
  await expect(canvas).toHaveAttribute('data-frame-hash', golden.hash);
  await expect(canvas).toHaveAttribute('width', String(golden.width));
  await expect(canvas).toHaveAttribute('height', String(golden.height));
}
