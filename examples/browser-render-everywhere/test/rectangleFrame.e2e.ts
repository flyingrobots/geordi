import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RectangleFrameCanvas } from '../src/rectangleWasm.js';
import { canonicalJsonPort, type JsonObject, type JsonValue } from '@flyingrobots/geordi-core';

class MissingRectangleGoldenError extends Error {}

function isRecord(value: JsonValue): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rectangleGolden() {
  const path = new URL('../../../fixtures/render-everywhere/frame-hashes.geordi.json', import.meta.url);
  const manifest = canonicalJsonPort.parse(readFileSync(path, 'utf8'));
  if (Array.isArray(manifest)) {
    for (const entry of manifest as readonly JsonValue[]) {
      if (!isRecord(entry)) continue;
      const { id, width, height, hash } = entry;
      if (id !== 'render-everywhere:hello-panel') continue;
      if (typeof width === 'number' && typeof height === 'number' && typeof hash === 'string') {
        return { id, width, height, hash };
      }
    }
  }
  throw new MissingRectangleGoldenError();
}

test('the rectangle canvas has the shared canonical frame hash', { tag: '@frame-hash' }, async ({ page, browserName }, testInfo) => {
  const golden = rectangleGolden();
  await page.addInitScript(() => {
    class UnexpectedFrameReadbackError extends Error {}
    CanvasRenderingContext2D.prototype.getImageData = () => { throw new UnexpectedFrameReadbackError(); };
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Rectangles' }).click();
  const canvas = page.locator('canvas[data-geordi-render-canvas="true"]');
  await expect(canvas).toBeVisible();
  await expect(canvas).toHaveAttribute('data-frame-hash', /^sha256:[0-9a-f]{64}$/u);
  const actualHash = await canvas.getAttribute('data-frame-hash');
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  const { GEORDI_FRAME_EVIDENCE: evidence } = process.env;
  const nativeMismatch = evidence && join(evidence, 'native', encodeURIComponent(golden.id) + '.rgba');
  if (actualHash !== golden.hash || (nativeMismatch && existsSync(nativeMismatch))) {
    const directory = evidence ? join(evidence, browserName) : testInfo.outputPath('frame-diff');
    mkdirSync(directory, { recursive: true });
    const browser = join(directory, 'browser.rgba');
    const native = join(directory, 'native.rgba');
    const captured = await canvas.evaluate(element => {
      const frame = element as RectangleFrameCanvas;
      const rgba = frame.copyRectangleRgba();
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
        '--frame-hash', '--dump-unless', '-', native, 'fixtures/render-everywhere/hello-panel'], { cwd: root });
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
});

test('a missing rectangle module produces a visible failure', async ({ page }) => {
  await page.route('**/geordi_raster_wasm.wasm', route => route.fulfill({ status: 404 }));
  await page.goto('/');
  await expect(page.getByRole('alert')).toHaveText('Could not load the rectangle WebAssembly renderer.');
  await expect(page.locator('[data-frame-hash]')).toHaveCount(0);
});
